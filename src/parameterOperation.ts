import { bindable, resolveParameters } from './parameters.ts'
import { validatePart, type Part } from './project.ts'
const literal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i

export type ParameterOperation =
  | { kind: 'dimension'; feature: number; key: string; value: number }
  | { kind: 'variable'; name: string; value: number }

export function readParameter(part: Part, operation: ParameterOperation): number | undefined {
  if (operation.kind === 'variable') {
    const expression = part.parameters?.variables
      .find((item) => item.name === operation.name)
      ?.expression.trim()
    return expression && literal.test(expression) ? Number(expression) : undefined
  }
  if (operation.kind !== 'dimension' || part.designTable || !bindable(operation.key)) return undefined
  const feature = part.features.find((item) => item.id === operation.feature && !item.off)
  if (!feature || !Object.hasOwn(feature.p, operation.key)) return undefined
  if (part.parameters?.bindings.some((row) => row.feature === feature.id && row.parameter === operation.key))
    return undefined
  return feature.p[operation.key]
}

export function parameterConflict(base: Part, latest: Part, operation: ParameterOperation) {
  if (readParameter(base, operation) !== readParameter(latest, operation)) return true
  if (operation.kind === 'variable')
    return JSON.stringify(base.parameters?.bindings) !== JSON.stringify(latest.parameters?.bindings)
  const structure = (part: Part) => {
    const feature = part.features.find((item) => item.id === operation.feature)
    return feature ? { ...feature, p: undefined } : undefined
  }
  return JSON.stringify(structure(base)) !== JSON.stringify(structure(latest))
}

export function applyParameter(part: Part, operation: ParameterOperation): Part {
  if (!operation || !Number.isFinite(operation.value) || readParameter(part, operation) === undefined)
    throw Error('参数不存在、受配置或方程驱动，或数值无效')
  const next =
    operation.kind === 'variable'
      ? {
          ...part,
          parameters: {
            ...part.parameters!,
            variables: part.parameters!.variables.map((row) =>
              row.name === operation.name ? { ...row, expression: String(operation.value) } : row,
            ),
          },
        }
      : {
          ...part,
          features: part.features.map((feature) =>
            feature.id === operation.feature
              ? { ...feature, p: { ...feature.p, [operation.key]: operation.value } }
              : feature,
          ),
        }
  const result = resolveParameters(next)
  validatePart(result)
  return result
}
