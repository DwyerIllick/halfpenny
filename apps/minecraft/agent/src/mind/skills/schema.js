// Skill metadata: shape, validation, parameter checking and ${param} substitution.

export const KINDS = ['builtin', 'synth'];
export const STATUSES = ['active', 'provisional', 'flagged', 'retired'];

export function emptyStats() {
    return { runs: 0, successes: 0, avg_duration_ms: 0, recent: [], last_failure: null };
}

/** Fills defaults into a metadata object (does not validate). */
export function normalizeMeta(meta) {
    return {
        version: 1, kind: 'synth', description: '', params: { type: 'object', properties: {}, required: [] },
        preconditions: [], effects: '', examples: [], success_check: null, calls: [], stationary: false,
        timeout_s: null, status: 'active', created_by: 'synth', enabled: true,
        author: 'Your companion', origin: 'Written by your companion', updated_at: new Date().toISOString(),
        ...meta,
        stats: { ...emptyStats(), ...(meta.stats || {}) },
    };
}

const NAME_RE = /^[a-z][a-z0-9_]{1,47}$/;

/** @returns {string[]} problems; empty when the metadata is valid. */
export function validateMeta(meta) {
    const p = [];
    if (!meta || typeof meta !== 'object') return ['metadata is not an object'];
    if (!NAME_RE.test(meta.name || '')) p.push(`name "${meta.name}" must be snake_case, 2-48 chars`);
    if (!KINDS.includes(meta.kind)) p.push(`kind must be one of ${KINDS.join(', ')}`);
    if (!meta.description || meta.description.length < 8) p.push('description is missing or too short');
    if (!Number.isInteger(meta.version) || meta.version < 1) p.push('version must be a positive integer');
    const ps = meta.params;
    if (!ps || ps.type !== 'object' || typeof ps.properties !== 'object') p.push('params must be a JSON schema of type object with properties');
    else {
        for (const r of ps.required || []) if (!(r in ps.properties)) p.push(`required param "${r}" is not in properties`);
        for (const [k, s] of Object.entries(ps.properties)) if (!s || !s.type) p.push(`param "${k}" has no type`);
    }
    if (!Array.isArray(meta.examples)) p.push('examples must be an array');
    if (meta.kind === 'builtin' && !meta.command && !meta.impl) p.push('builtin skill needs command or impl');
    if (!STATUSES.includes(meta.status)) p.push(`status must be one of ${STATUSES.join(', ')}`);
    if (meta.success_check != null && typeof meta.success_check !== 'object') p.push('success_check must be an object or null');
    return p;
}

function typeOk(type, v) {
    switch (type) {
        case 'string': return typeof v === 'string';
        case 'integer': return Number.isInteger(v);
        case 'number': return typeof v === 'number' && Number.isFinite(v);
        case 'boolean': return typeof v === 'boolean';
        case 'object': return v !== null && typeof v === 'object' && !Array.isArray(v);
        case 'array': return Array.isArray(v);
        default: return true;
    }
}

/**
 * Checks params against the skill's schema, coercing numeric strings. Fills defaults.
 * @returns {{ok: boolean, params: object, errors: string[]}}
 */
export function checkParams(schema, input = {}) {
    const errors = [];
    const out = {};
    const props = schema?.properties || {};
    const given = input && typeof input === 'object' ? input : {};
    for (const key of Object.keys(given)) if (!(key in props)) errors.push(`unknown param "${key}"`);
    for (const [key, s] of Object.entries(props)) {
        let v = given[key];
        if (v === undefined || v === null) {
            if (s.default !== undefined) out[key] = s.default;
            else if ((schema.required || []).includes(key)) errors.push(`missing param "${key}"`);
            continue;
        }
        if ((s.type === 'integer' || s.type === 'number') && typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v))) v = Number(v);
        if (s.type === 'boolean' && typeof v === 'string' && /^(true|false)$/i.test(v)) v = v.toLowerCase() === 'true';
        // a plain word for a target ("Ann", "cow", "10 64 -3") is looked up when it runs
        if (s.format === 'target' && typeof v === 'string' && v.trim()) { out[key] = v.trim(); continue; }
        // a position is a position, whichever way it is written
        if (s.format === 'target' && v && typeof v === 'object') {
            const at = Array.isArray(v) ? v : Array.isArray(v.position) ? v.position : [v.x, v.y, v.z].every((n) => n !== undefined) ? [v.x, v.y, v.z] : null;
            if (at?.length === 3 && at.every((n) => Number.isFinite(Number(n)))) { out[key] = { block_loc: at.map((n) => Math.floor(Number(n))) }; continue; }
        }
        if (!typeOk(s.type, v)) { errors.push(`param "${key}" should be ${s.type}`); continue; }
        if (s.enum && !s.enum.includes(v)) { errors.push(`param "${key}" must be one of ${s.enum.join(', ')}`); continue; }
        if (typeof v === 'number') {
            if (s.minimum !== undefined && v < s.minimum) { errors.push(`param "${key}" must be >= ${s.minimum}`); continue; }
            if (s.maximum !== undefined && v > s.maximum) { errors.push(`param "${key}" must be <= ${s.maximum}`); continue; }
        }
        out[key] = v;
    }
    return { ok: errors.length === 0, params: out, errors };
}

/**
 * Replaces ${name} in strings (deeply) with params. A string that is exactly "${name}" takes the param's
 * own type (so "${count}" becomes the number). Unknown names are left as they are.
 */
export function substitute(value, params) {
    if (typeof value === 'string') {
        const whole = value.match(/^\$\{([a-zA-Z_][\w.]*)\}$/);
        if (whole) return lookup(params, whole[1]) ?? value;
        return value.replace(/\$\{([a-zA-Z_][\w.]*)\}/g, (m, k) => { const v = lookup(params, k); return v === undefined ? m : String(v); });
    }
    if (Array.isArray(value)) return value.map(v => substitute(v, params));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, params)]));
    return value;
}

function lookup(obj, path) {
    return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

/** Mindcraft command param spec → JSON schema property. */
export function commandParamToSchema(param) {
    const base = { description: param.description || '' };
    switch (param.type) {
        case 'int': return { ...base, type: 'integer', ...domain(param) };
        case 'float': return { ...base, type: 'number', ...domain(param) };
        case 'boolean': return { ...base, type: 'boolean' };
        case 'BlockName': return { ...base, type: 'string', format: 'block_name' };
        case 'ItemName': return { ...base, type: 'string', format: 'item_name' };
        case 'BlockOrItemName': return { ...base, type: 'string', format: 'block_or_item_name' };
        case 'ItemCounts': return { ...base, type: 'object', format: 'item_counts', description: (base.description + ' Object of item name -> count, e.g. {"oak_planks": 4}.').trim() };
        case 'Target': return { ...base, type: 'object', format: 'target',
            description: (base.description + ' Object with exactly one field: player | entity_type | entity_id | block_type | block_loc ([x,y,z]).').trim() };
        default: return { ...base, type: 'string' };
    }
}

function domain(param) {
    const d = {};
    if (Array.isArray(param.domain)) {
        if (Number.isFinite(param.domain[0])) d.minimum = param.domain[0];
        if (Number.isFinite(param.domain[1]) && param.domain[1] < Number.MAX_SAFE_INTEGER) d.maximum = param.domain[1];
    }
    return d;
}
