/** Helpers the azure-devops lint rules share: finding `new Pipeline({...})` literals and reporting on them. */

import type { LintDiagnostic } from "@intentius/chant/lint/rule";
import { ts } from "@intentius/chant/lint/typescript";

/** The object literal passed to each `new Pipeline({...})` in the file. */
export function pipelineLiterals(sourceFile: ts.SourceFile): ts.ObjectLiteralExpression[] {
  const found: ts.ObjectLiteralExpression[] = [];
  function visit(node: ts.Node): void {
    if (ts.isNewExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
      const arg = node.arguments?.[0];
      if (name === "Pipeline" && arg && ts.isObjectLiteralExpression(arg)) found.push(arg);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return found;
}

/** Whether the object literal writes `key`. */
export function hasProperty(obj: ts.ObjectLiteralExpression, key: string, sourceFile: ts.SourceFile): boolean {
  return obj.properties.some((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText(sourceFile) === key);
}

export function at(sourceFile: ts.SourceFile, node: ts.Node, ruleId: string, severity: LintDiagnostic["severity"], message: string): LintDiagnostic {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { file: sourceFile.fileName, line: line + 1, column: character + 1, ruleId, severity, message };
}
