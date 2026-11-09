import { parse } from 'acorn';
import { parse as parseHtml, parseFragment } from 'parse5';

const HTML_PROPERTIES = new Set(['innerHTML', 'outerHTML', 'srcdoc']);
const HTML_METHODS = new Set(['insertAdjacentHTML', 'setHTML', 'setHTMLUnsafe', 'parseFromString', 'createContextualFragment', 'write', 'writeln']);

function literalString(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  if (node?.type === 'BinaryExpression' && node.operator === '+') {
    const left = literalString(node.left), right = literalString(node.right);
    if (left !== null && right !== null) return left + right;
  }
  return null;
}

function memberName(node) {
  if (node?.type !== 'MemberExpression') return null;
  return node.computed ? literalString(node.property) : node.property.name;
}

/**
 * Inspect parsed markup for executable content; source documents may load only local external scripts.
 * @param {string} markup HTML source or a literal UI fragment.
 * @param {{document?: boolean}} [options] True only for the application's HTML entry document.
 * @returns {string[]} Policy violations, empty when the markup follows the project's static-template policy.
 */
export function checkMarkup(markup, { document = false } = {}) {
  const errors = [];
  const tree = document ? parseHtml(markup) : parseFragment(markup);
  function visit(node) {
    const attrs = new Map((node.attrs || []).map(attr => [attr.name, attr.value]));
    if (node.tagName === 'script') {
      const src = attrs.get('src');
      if (!document || !src || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(src) || (node.childNodes || []).some(child => child.value?.trim())) errors.push('executable script in markup');
    }
    if (['iframe', 'object', 'embed', 'base'].includes(node.tagName)) errors.push(`unexpected active element ${node.tagName}`);
    for (const [name, value] of attrs) {
      if (/^on/i.test(name) || name === 'srcdoc') errors.push(`executable attribute ${name}`);
      if (['href', 'src', 'action', 'formaction'].includes(name)) {
        const normalized = value.replace(/[\u0000-\u0020]/g, '').toLowerCase();
        if (/^(javascript|vbscript|data):/.test(normalized)) errors.push(`unsafe URL in ${name}`);
      }
    }
    for (const child of node.childNodes || []) visit(child);
    if (node.content) visit(node.content);
  }
  visit(tree);
  return errors;
}

/**
 * Enforce the source-level rule that HTML writes contain only literal, inert templates.
 * This is a conservative regression check, not a general JavaScript taint analysis.
 * User/task/agent text must use textContent or form values instead of HTML insertion.
 * @param {string} source Frontend JavaScript source to parse as an ES module.
 * @returns {string[]} Violations with source lines. Indirect aliases are outside this check's scope.
 */
export function checkDomSinks(source) {
  const errors = [];
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  function report(node, message) { errors.push(`line ${node.loc.start.line}: ${message}`); }
  function visit(node) {
    if (node.type === 'AssignmentExpression' && HTML_PROPERTIES.has(memberName(node.left))) {
      const value = literalString(node.right);
      if (node.operator !== '=' || value === null || memberName(node.left) === 'srcdoc') report(node, 'HTML assignment must be a static template; use textContent for data');
      else for (const message of checkMarkup(value)) report(node, message);
    }
    if (node.type === 'CallExpression' && HTML_METHODS.has(memberName(node.callee))) report(node, 'HTML parsing methods require a reviewed policy change');
    if ((node.type === 'CallExpression' || node.type === 'NewExpression') && node.callee.type === 'Identifier' && ['eval', 'Function'].includes(node.callee.name)) report(node, 'dynamic code execution is prohibited');
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) { for (const child of value) if (child?.type) visit(child); }
      else if (value?.type) visit(value);
    }
  }
  visit(ast);
  return errors;
}
