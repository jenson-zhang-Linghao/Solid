using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace SolidNative
{
    public static class Import
    {
        private const int MiB = 1024 * 1024;
        private sealed class PartTarget
        {
            public string Path;
            public string Configuration;
            public List<int> Instances = new List<int>();
        }

        // The executable owns a fresh desktop session. It opens the staged input
        // read-only and never saves a change back into any native document.
        public static void Run(string input, string output)
        {
            input = Path.GetFullPath(input);
            output = Path.GetFullPath(output);
            string directory = Path.GetDirectoryName(input);
            string ext = Path.GetExtension(input).ToLowerInvariant();
            if (!File.Exists(input) || !output.EndsWith(".solidworks.json", StringComparison.OrdinalIgnoreCase) ||
                (ext != ".sldprt" && ext != ".sldasm" && ext != ".slddrw"))
                throw new InvalidOperationException("INPUT");
            if (Process.GetProcessesByName("SLDWORKS").Length != 0)
                throw new InvalidOperationException("SESSION");

            Type progId = Type.GetTypeFromProgID("SldWorks.Application");
            if (progId == null) throw new InvalidOperationException("INSTALL");
            ISldWorks app = (ISldWorks)Activator.CreateInstance(progId);
            string work = null;
            try
            {
                if (app.GetFirstDocument() != null) throw new InvalidOperationException("SESSION");
                work = Path.Combine(Path.GetTempPath(), "solid-native-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(work);
                string previousDirectory = app.GetCurrentWorkingDirectory();
                int documentFolders = (int)swSearchFolderTypes_e.swDocumentType;
                string previousFolders = app.GetSearchFolders(documentFolders);
                int useSearch = (int)swUserPreferenceToggle_e.swUseFolderSearchRules;
                bool previousSearch = app.GetUserPreferenceToggle(useSearch);
                try
                {
                    app.Visible = true;
                    app.SetCurrentWorkingDirectory(directory);
                    app.SetSearchFolders(documentFolders, directory);
                    app.SetUserPreferenceToggle(useSearch, true);
                    Convert(app, input, output, ext, directory, work);
                }
                finally
                {
                    TryCleanup(delegate { app.SetCurrentWorkingDirectory(previousDirectory); });
                    TryCleanup(delegate { app.SetSearchFolders(documentFolders, previousFolders ?? ""); });
                    TryCleanup(delegate { app.SetUserPreferenceToggle(useSearch, previousSearch); });
                }
            }
            finally
            {
                if (work != null)
                {
                    TryCleanup(delegate { app.CloseAllDocuments(true); });
                    TryCleanup(delegate { app.ExitApp(); });
                    TryCleanup(delegate { Directory.Delete(work, true); });
                }
            }
        }

        private static void Convert(ISldWorks app, string input, string output, string ext, string directory, string work)
        {
            int kind = ext == ".sldprt" ? (int)swDocumentTypes_e.swDocPART :
                       ext == ".sldasm" ? (int)swDocumentTypes_e.swDocASSEMBLY : (int)swDocumentTypes_e.swDocDRAWING;
            int errors = 0, warnings = 0;
            int openOptions = (int)(swOpenDocOptions_e.swOpenDocOptions_Silent | swOpenDocOptions_e.swOpenDocOptions_ReadOnly);
            IModelDoc2 doc = app.OpenDoc6(input, kind, openOptions, "", ref errors, ref warnings) as IModelDoc2;
            if (doc == null || !String.Equals(Path.GetFullPath(doc.GetPathName()), input, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("OPEN");
            CheckOpenDocuments(app, directory);

            var notices = new List<string>();
            if (errors != 0) notices.Add("SolidWorks 打开状态码 " + errors + "。请核对引用和文件版本。");
            if (warnings != 0) notices.Add("SolidWorks 打开警告码 " + warnings + "。");
            string configuration = kind == (int)swDocumentTypes_e.swDocDRAWING ? "" : CleanLabel(doc.ConfigurationManager.ActiveConfiguration.Name);
            var result = new Dictionary<string, object>();
            result.Add("format", "solid-native-solidworks");
            result.Add("schemaVersion", 1);
            result.Add("type", ext.Substring(1));
            result.Add("source", new { file = Path.GetFileName(input), configuration = configuration, version = CleanLabel(app.RevisionNumber()) });
            result.Add("warnings", notices);
            if (kind == (int)swDocumentTypes_e.swDocDRAWING)
            {
                var drawing = (IDrawingDoc)doc;
                result.Add("sheets", ReadSheets(drawing, directory, notices));
                IExportPdfData pdf = app.GetExportFileData((int)swExportDataFileType_e.swExportPdfData) as IExportPdfData;
                if (pdf == null || !pdf.SetSheets((int)swExportDataSheetsToExport_e.swExportData_ExportAllSheets, null))
                    throw new InvalidOperationException("PDF");
                pdf.ViewPdfAfterSaving = false;
                string path = Path.Combine(work, "drawing.pdf");
                Save(app, doc, path, pdf, notices, directory);
                result.Add("pdf", ReadAsset(path, 30 * MiB));
            }
            else
            {
                var targets = new Dictionary<string, PartTarget>();
                int componentCount = 0;
                if (kind == (int)swDocumentTypes_e.swDocASSEMBLY)
                {
                    var assembly = (IAssemblyDoc)doc;
                    assembly.ResolveAllLightWeightComponents(false);
                    IConfiguration config = doc.ConfigurationManager.ActiveConfiguration as IConfiguration;
                    IComponent2 root = config == null ? null : config.GetRootComponent3(true) as IComponent2;
                    if (root == null) throw new InvalidOperationException("ASSEMBLY");
                    var components = new List<Dictionary<string, object>>();
                    int missing = Visit(root, 0, 1, directory, components, targets);
                    componentCount = components.Count;
                    if (missing > 0) notices.Add("有 " + missing + " 个装配引用不可用。层级已保留，几何仅包含已解析的组件。");
                    result.Add("components", components);
                }
                string path = Path.Combine(work, "geometry.step");
                try
                {
                    SaveStep(app, doc, path, notices, directory);
                    result.Add("step", ReadAsset(path, 20 * MiB));
                }
                catch (InvalidOperationException e)
                {
                    if (ext != ".sldasm" || (e.Message != "EXPORT" && e.Message != "ASSET")) throw;
                    notices.Add("此装配的 STEP 几何未能导出或超出交换大小上限。可查看原装配层级。");
                }
                if (componentCount <= 192 && targets.Count > 0 && targets.Count <= 96)
                {
                    string whole = result.ContainsKey("step") ? (string)result["step"] : "";
                    var definitions = ReadDefinitions(app, targets.Values, directory, work, 47 * MiB - whole.Length, notices);
                    if (definitions.Count != 0) result.Add("definitions", definitions);
                }
            }

            var json = new JavaScriptSerializer { MaxJsonLength = 50 * MiB, RecursionLimit = 96 };
            string text = json.Serialize(result);
            if (Encoding.UTF8.GetByteCount(text) > 50 * MiB) throw new InvalidOperationException("ASSET");
            using (var stream = new FileStream(output, FileMode.CreateNew, FileAccess.Write))
            using (var writer = new StreamWriter(stream, new UTF8Encoding(false)))
                writer.Write(text);
        }

        private static int Visit(IComponent2 parent, int parentId, int depth, string directory,
            List<Dictionary<string, object>> results, Dictionary<string, PartTarget> targets)
        {
            Array children = parent.GetChildren() as Array;
            if (children == null || children.Length == 0) return 0;
            if (depth > 32) throw new InvalidOperationException("ASSEMBLY_LIMIT");
            int missing = 0;
            foreach (object item in children)
            {
                IComponent2 child = (IComponent2)item;
                if (results.Count >= 12000) throw new InvalidOperationException("ASSEMBLY_LIMIT");
                string declared = child.GetPathName() ?? "";
                bool suppressed = child.IsSuppressed();
                IModelDoc2 loaded = suppressed ? null : child.GetModelDoc2() as IModelDoc2;
                string actual = loaded == null ? "" : loaded.GetPathName();
                if (loaded != null && !(child.IsVirtual && String.IsNullOrEmpty(actual))) RequireProjectFile(actual, directory);
                string file = Leaf(String.IsNullOrEmpty(declared) ? actual : declared);
                string kind = file.EndsWith(".sldasm", StringComparison.OrdinalIgnoreCase) ? "assembly" :
                              file.EndsWith(".sldprt", StringComparison.OrdinalIgnoreCase) ? "part" : "unknown";
                if (!suppressed && loaded == null) missing++;
                var entry = new Dictionary<string, object>();
                int id = results.Count + 1;
                entry.Add("id", id);
                entry.Add("parent", parentId);
                entry.Add("name", CleanLabel(child.Name2));
                entry.Add("file", file);
                string configuration = child.ReferencedConfiguration;
                entry.Add("configuration", CleanLabel(configuration));
                entry.Add("kind", kind);
                entry.Add("state", suppressed ? "suppressed" : loaded == null ? "missing" : child.IsHidden(false) ? "hidden" : "resolved");
                IMathTransform transform = suppressed || loaded == null ? null : child.Transform2 as IMathTransform;
                double[] coefficients = transform == null ? null : transform.ArrayData as double[];
                if (coefficients != null && coefficients.Length >= 13)
                {
                    double[] take = new double[13];
                    Array.Copy(coefficients, take, 13);
                    for (int j = 9; j < 12; j++) take[j] *= 1000;
                    entry.Add("transform", take);
                }
                results.Add(entry);
                if (loaded != null && kind == "part" && !String.IsNullOrEmpty(actual) && !String.IsNullOrEmpty(configuration))
                {
                    string path = Path.GetFullPath(actual);
                    string key = path.ToUpperInvariant() + "\0" + configuration;
                    PartTarget target;
                    if (!targets.TryGetValue(key, out target))
                    {
                        target = new PartTarget { Path = path, Configuration = configuration };
                        targets.Add(key, target);
                    }
                    target.Instances.Add(id);
                }
                if (!suppressed && kind != "part") missing += Visit(child, id, depth + 1, directory, results, targets);
            }
            return missing;
        }

        private static List<object> ReadDefinitions(ISldWorks app, IEnumerable<PartTarget> targets,
            string directory, string work, int budget, List<string> notices)
        {
            var result = new List<object>();
            int omitted = 0;
            foreach (PartTarget target in targets)
            {
                int errors = 0, warnings = 0, status = 0;
                IModelDoc2 doc = null;
                string previous = null;
                try
                {
                    if (budget < 4096) throw new InvalidOperationException("ASSET");
                    int options = (int)(swOpenDocOptions_e.swOpenDocOptions_Silent | swOpenDocOptions_e.swOpenDocOptions_ReadOnly);
                    doc = app.OpenDoc6(target.Path, (int)swDocumentTypes_e.swDocPART, options, "", ref errors, ref warnings) as IModelDoc2;
                    if (doc == null || errors != 0 || !String.Equals(doc.GetPathName(), target.Path, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("OPEN");
                    IModelDoc2 active = app.ActivateDoc3(Path.GetFileName(target.Path), false,
                        (int)swRebuildOnActivation_e.swDontRebuildActiveDoc, ref status) as IModelDoc2;
                    if (active == null || !String.Equals(active.GetPathName(), target.Path, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("ACTIVATE");
                    CheckOpenDocuments(app, directory);
                    previous = doc.ConfigurationManager.ActiveConfiguration.Name;
                    if (!String.Equals(previous, target.Configuration, StringComparison.Ordinal) &&
                        !doc.ShowConfiguration2(target.Configuration))
                        throw new InvalidOperationException("CONFIGURATION");
                    if (!doc.ForceRebuild3(false) ||
                        !String.Equals(doc.ConfigurationManager.ActiveConfiguration.Name, target.Configuration, StringComparison.Ordinal))
                        throw new InvalidOperationException("CONFIGURATION");
                    doc.ClearSelection2(true);
                    string path = Path.Combine(work, "component-" + target.Instances[0] + ".step");
                    SaveStep(app, doc, path, new List<string>(), directory);
                    string step = ReadAsset(path, Math.Min(20 * MiB, budget / 4 * 3));
                    budget -= step.Length;
                    result.Add(new { instances = target.Instances, step = step });
                }
                catch (InvalidOperationException e)
                {
                    // Preserve the whole-assembly preview if an individual configuration cannot be exported.
                    if (e.Message == "REFERENCE") throw;
                    omitted++;
                }
                catch (System.Runtime.InteropServices.COMException) { omitted++; }
                finally
                {
                    if (doc != null && previous != null && !String.Equals(previous, target.Configuration, StringComparison.Ordinal))
                        TryCleanup(delegate { doc.ShowConfiguration2(previous); });
                }
            }
            if (omitted > 0) notices.Add("有 " + omitted + " 个零件配置未能导出组件 STEP，可在浏览器补充独立 STEP。");
            return result;
        }

        private static List<object> ReadSheets(IDrawingDoc drawing, string directory, List<string> notices)
        {
            Array names = drawing.GetSheetNames() as Array;
            if (names == null || names.Length < 1 || names.Length > 200) throw new InvalidOperationException("DRAWING");
            var sheets = new List<object>();
            int totalViews = 0, totalDimensions = 0, missing = 0;
            bool incompleteDimensions = false;
            foreach (string name in names)
            {
                if (!drawing.ActivateSheet(name)) throw new InvalidOperationException("DRAWING");
                ISheet sheet = drawing.GetCurrentSheet() as ISheet;
                if (sheet == null) throw new InvalidOperationException("DRAWING");
                double width, height;
                sheet.GetSize(out width, out height);
                double[] properties = sheet.GetProperties() as double[];
                if (properties == null || properties.Length < 4) throw new InvalidOperationException("DRAWING");
                var views = new List<object>();
                IView first = drawing.GetFirstView() as IView;
                var dimensions = ReadDimensions(first, ref totalDimensions, ref incompleteDimensions);
                for (IView view = first == null ? null : first.GetNextView() as IView; view != null; view = view.GetNextView() as IView)
                {
                    if (++totalViews > 10000) throw new InvalidOperationException("DRAWING");
                    string reference = Leaf(view.GetReferencedModelName());
                    IModelDoc2 loaded = view.ReferencedDocument as IModelDoc2;
                    if (loaded != null) RequireProjectFile(loaded.GetPathName(), directory);
                    else if (!String.IsNullOrEmpty(reference)) missing++;
                    var item = new Dictionary<string, object>();
                    item.Add("name", CleanLabel(view.GetName2()));
                    item.Add("model", reference);
                    item.Add("configuration", CleanLabel(view.ReferencedConfiguration));
                    item.Add("scale", view.ScaleDecimal);
                    double[] outline = view.GetOutline() as double[];
                    if (outline != null && outline.Length == 4) item.Add("outline", Array.ConvertAll(outline, n => n * 1000));
                    var strings = ReadDimensions(view, ref totalDimensions, ref incompleteDimensions);
                    if (strings.Count != 0) item.Add("dimensions", strings);
                    views.Add(item);
                }
                sheets.Add(new { name = CleanLabel(name), width = width * 1000, height = height * 1000, scale = new double[] { properties[2], properties[3] }, views = views, dimensions = dimensions });
            }
            if (missing > 0) notices.Add("有 " + missing + " 个视图的模型引用不可用。PDF 以 SolidWorks 能输出的图纸状态为准。");
            if (incompleteDimensions) notices.Add("部分结构化尺寸文字不可读取或超出上限。可在图纸 PDF 中核对标注。");
            return sheets;
        }

        private static List<string[]> ReadDimensions(IView view, ref int total, ref bool incomplete)
        {
            var result = new List<string[]>();
            if (view == null) return result;
            Array text;
            try { text = view.GetDimensionDisplayString4() as Array; }
            catch (System.Runtime.InteropServices.COMException) { incomplete = true; return result; }
            if (text == null || text.Length == 0) return result;
            if (text.Rank != 1 || text.Length % 10 != 0) { incomplete = true; return result; }
            int start = text.GetLowerBound(0);
            for (int i = 0; i < text.Length; i += 10)
            {
                if (total >= 12000) { incomplete = true; break; }
                string[] values = new string[10];
                for (int j = 0; j < values.Length; j++) values[j] = CleanLabel(text.GetValue(start + i + j) as string, 500);
                result.Add(values);
                total++;
            }
            return result;
        }

        private static void SaveStep(ISldWorks app, IModelDoc2 doc, string path, List<string> notices, string directory)
        {
            int ap = (int)swUserPreferenceIntegerValue_e.swStepAP;
            int mode = (int)swUserPreferenceIntegerValue_e.swStepExportPreference;
            int system = (int)swUserPreferenceStringValue_e.swExportOutputCoordinateSystem;
            int separate = (int)swUserPreferenceToggle_e.swStepExportAtomicSave;
            int oldAp = app.GetUserPreferenceIntegerValue(ap);
            int oldMode = app.GetUserPreferenceIntegerValue(mode);
            string oldSystem = app.GetUserPreferenceStringValue(system);
            bool oldSeparate = app.GetUserPreferenceToggle(separate);
            try
            {
                app.SetUserPreferenceToggle(separate, false);
                if (!app.SetUserPreferenceIntegerValue(ap, 214) ||
                    !app.SetUserPreferenceIntegerValue(mode, (int)swAcisOutputGeometryPreference_e.swAcisOutputAsSolidAndSurface) ||
                    !app.SetUserPreferenceStringValue(system, ""))
                    throw new InvalidOperationException("PREFERENCES");
                Save(app, doc, path, null, notices, directory);
                if (File.Exists(Path.ChangeExtension(path, ".err")))
                    notices.Add("SolidWorks 生成了 STEP 转译日志。请在桌面端核对导出几何。");
            }
            finally
            {
                TryCleanup(delegate { app.SetUserPreferenceIntegerValue(ap, oldAp); });
                TryCleanup(delegate { app.SetUserPreferenceIntegerValue(mode, oldMode); });
                TryCleanup(delegate { app.SetUserPreferenceStringValue(system, oldSystem ?? ""); });
                TryCleanup(delegate { app.SetUserPreferenceToggle(separate, oldSeparate); });
            }
        }

        private static void Save(ISldWorks app, IModelDoc2 doc, string path, object options, List<string> notices, string directory)
        {
            int status = 0, errors = 0, warnings = 0;
            IModelDoc2 active = app.ActivateDoc3(Path.GetFileName(doc.GetPathName()), false, (int)swRebuildOnActivation_e.swDontRebuildActiveDoc, ref status) as IModelDoc2;
            if (active == null || !String.Equals(active.GetPathName(), doc.GetPathName(), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("ACTIVATE");
            CheckOpenDocuments(app, directory);
            bool saved = doc.Extension.SaveAs(path, (int)swSaveAsVersion_e.swSaveAsCurrentVersion,
                (int)swSaveAsOptions_e.swSaveAsOptions_Silent, options, ref errors, ref warnings);
            if (!saved || errors != 0 || !File.Exists(path))
                throw new InvalidOperationException("EXPORT");
            if (warnings != 0) notices.Add("SolidWorks 导出警告码 " + warnings + "。");
        }
        private static void CheckOpenDocuments(ISldWorks app, string directory)
        {
            Array docs = app.GetDocuments() as Array;
            if (docs == null) return;
            foreach (object item in docs)
            {
                IModelDoc2 loaded = item as IModelDoc2;
                string path = loaded == null ? "" : loaded.GetPathName();
                if (!String.IsNullOrEmpty(path)) RequireProjectFile(path, directory);
            }
        }
        private static void RequireProjectFile(string path, string directory)
        {
            if (String.IsNullOrEmpty(path)) throw new InvalidOperationException("REFERENCE");
            string prefix = directory.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!Path.GetFullPath(path).StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("REFERENCE");
        }
        private static string ReadAsset(string path, int limit)
        {
            var file = new FileInfo(path);
            if (!file.Exists || file.Length < 16 || file.Length > limit) throw new InvalidOperationException("ASSET");
            return System.Convert.ToBase64String(File.ReadAllBytes(path));
        }
        private static string Leaf(string name)
        {
            return String.IsNullOrEmpty(name) ? "" : CleanLabel(Path.GetFileName(name));
        }
        private static string CleanLabel(string name, int maxLength = 200)
        {
            if (String.IsNullOrEmpty(name)) return "";
            var chars = new StringBuilder();
            foreach (char ch in name)
            {
                chars.Append(Char.IsControl(ch) ? ' ' : ch);
                if (chars.Length == maxLength) break;
            }
            return chars.ToString();
        }
        private static void TryCleanup(Action action)
        {
            try { action(); } catch { }
        }
    }
}
