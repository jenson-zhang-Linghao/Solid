param(
    [Parameter(Mandatory=$true)][string]$InputDocument,
    [Parameter(Mandatory=$true)][string]$OutputPackage,
    [string]$ApiDirectory = $env:SOLIDWORKS_API_DIRECTORY
)
$ErrorActionPreference = 'Stop'
try {
    if (-not $ApiDirectory) {
        $ApiDirectory = Join-Path $env:ProgramFiles 'SOLIDWORKS Corp\SOLIDWORKS\api\redist'
    }
    $interop = Join-Path $ApiDirectory 'SolidWorks.Interop.sldworks.dll'
    $constants = Join-Path $ApiDirectory 'SolidWorks.Interop.swconst.dll'
    if (-not (Test-Path -LiteralPath $interop -PathType Leaf) -or -not (Test-Path -LiteralPath $constants -PathType Leaf)) {
        throw 'INSTALL'
    }
    [void][Reflection.Assembly]::LoadFrom($interop)
    [void][Reflection.Assembly]::LoadFrom($constants)
    $source = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'NativeImport.cs'), [Text.Encoding]::UTF8)
    Add-Type -TypeDefinition $source -Language CSharp -ReferencedAssemblies @($interop, $constants, 'System.dll', 'System.Core.dll', 'System.Web.Extensions.dll')
    [SolidNative.Import]::Run($InputDocument, $OutputPackage)
} catch {
    $errorObject = $_.Exception
    while ($errorObject.InnerException) { $errorObject = $errorObject.InnerException }
    $reason = $errorObject.Message
    if ($reason -notin @('INPUT','SESSION','INSTALL','OPEN','ASSEMBLY','ASSEMBLY_LIMIT','DRAWING','PDF','PREFERENCES','ACTIVATE','EXPORT','REFERENCE','ASSET')) {
        Write-Warning $reason
        $reason = 'ADAPTER'
    }
    [Console]::Error.WriteLine("SOLID-NATIVE:$reason")
    exit 1
}
