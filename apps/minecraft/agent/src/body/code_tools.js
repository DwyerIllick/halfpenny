// Checks code the companion wrote before it runs, and makes it stoppable. It reads the code's syntax tree with
// acorn and never runs anything.
import { parse } from 'acorn';
import * as skills from './library/skills.js';
import * as world from './library/world.js';

const LOOPS = ['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement'];
const JUMPS = ['ReturnStatement', 'BreakStatement', 'ContinueStatement', 'ThrowStatement'];
const FUNCTIONS = ['FunctionExpression', 'ArrowFunctionExpression', 'FunctionDeclaration'];
export const CHECK = '; if (__tick()) return;';

const parseScript = (source) => parse(source, { ecmaVersion: 'latest', sourceType: 'script' });

function walk(node, visit, parents = []) {
    for (const key in node) {
        const child = node[key];
        for (const c of Array.isArray(child) ? child : [child])
            if (c && typeof c.type === 'string') walk(c, visit, [...parents, node]);
    }
    visit(node, parents);
}

/**
 * Adds a check after every statement and at the start of every loop round and function. __tick() is true once the
 * companion was told to stop, and throws when the code has run for long without giving anything else a turn.
 */
export function addInterruptChecks(source) {
    const tree = parseScript(source), inserts = [];
    const add = (pos, text) => inserts.push({ pos, text, order: inserts.length });
    walk(tree, (node, parents) => {
        if (node.type === 'BlockStatement') {
            const owner = parents.at(-1);
            if (LOOPS.includes(owner?.type) || FUNCTIONS.includes(owner?.type)) add(directives(node), CHECK);
            for (const s of node.body) if (!JUMPS.includes(s.type) && !s.directive) add(s.end, CHECK);
        } else if (LOOPS.includes(node.type) && node.body.type !== 'BlockStatement') {
            add(node.body.start, '{ if (__tick()) return; ');
            add(node.body.end, ' }');
        } else if (node.type === 'ArrowFunctionExpression' && node.expression) {
            // recursion through one-line functions is counted too
            const inParens = node.body.start > node.start && source.slice(0, node.body.start).trimEnd().endsWith('(');
            if (!inParens) { add(node.body.start, '(__tick(), '); add(node.body.end, ')'); }
        }
    });
    inserts.sort((a, b) => a.pos - b.pos || a.order - b.order);
    let result = '', last = 0;
    for (const { pos, text } of inserts) { result += source.slice(last, pos) + text; last = pos; }
    return result + source.slice(last);
}

function directives(block) {
    const past = block.body.filter((s) => s.directive).at(-1);
    return past ? past.end : block.start + 1;
}

let known = null;
/** The skills.* and world.* functions there are. */
export function knownFunctions() {
    const names = (module, from) => Object.keys(from).filter((k) => typeof from[k] === 'function').map((k) => `${module}.${k}`);
    return known ??= new Set([...names('skills', skills), ...names('world', world)]);
}

/** Problems worth sending back to the writer before trying the code, or null. */
export function lintCode(source, functions = knownFunctions()) {
    let tree;
    try { tree = parseScript(source); }
    catch (err) { return `The code can not be parsed: ${err.message}`; }
    const problems = [];
    const line = (node) => source.slice(0, node.start).split('\n').length - 1;
    walk(tree, (node, parents) => {
        if (node.type === 'Identifier' && node.name === '__tick') problems.push(`line ${line(node)}: the name __tick is taken`);
        if (node.type === 'ImportExpression') problems.push(`line ${line(node)}: import() is not available`);
        if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression' || node.callee.computed) return;
        const { object, property } = node.callee;
        if (object.type !== 'Identifier' || !['skills', 'world'].includes(object.name)) return;
        const name = `${object.name}.${property.name}`;
        if (!functions.has(name)) problems.push(`line ${line(node)}: there is no function ${name}`);
        else if (skills[property.name]?.constructor.name === 'AsyncFunction' && object.name === 'skills' && parents.at(-1)?.type === 'ExpressionStatement')
            problems.push(`line ${line(node)}: ${name}(...) must be awaited`);
    });
    return problems.length ? `Problems in the code:\n${[...new Set(problems)].join('\n')}` : null;
}

export const SPIN_LIMIT_MS = 2500;

/**
 * The __tick() for one compartment. A round of the event loop passing resets the clock, so only code that never
 * waits runs out of time.
 */
export function makeTick(stopped, { limit = SPIN_LIMIT_MS, now = Date.now, later = setImmediate } = {}) {
    let since = 0;
    return () => {
        if (stopped()) return true;
        if (!since) { since = now(); later(() => { since = 0; }); }
        else if (now() - since > limit) throw new Error('This code ran for too long without waiting for anything.');
        return false;
    };
}
