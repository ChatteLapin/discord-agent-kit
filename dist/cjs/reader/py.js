"use strict";
// Small helpers that reproduce the Python semantics the original implementation relied on
// (truthiness, str(), dict.get on untrusted JSON, int()/float() parsing, code-point lengths).
// Keeping these explicit avoids subtle JS differences on attacker-controlled Discord payloads.
Object.defineProperty(exports, "__esModule", { value: true });
exports.PY_SPACE_CHARS = void 0;
exports.isDict = isDict;
exports.truthy = truthy;
exports.get = get;
exports.getOr = getOr;
exports.or = or;
exports.pyIter = pyIter;
exports.pyTypeName = pyTypeName;
exports.pyStr = pyStr;
exports.pyJoin = pyJoin;
exports.cpLen = cpLen;
exports.cpSlice = cpSlice;
exports.cmpCodePoints = cmpCodePoints;
exports.pyStrip = pyStrip;
exports.digitValue = digitValue;
exports.ndToAscii = ndToAscii;
exports.pyIntStr = pyIntStr;
exports.pyFloat = pyFloat;
exports.pyQuote = pyQuote;
exports.asciiDigits = asciiDigits;
/** A plain JSON object (Python dict). Arrays and null are not dicts. */
function isDict(x) {
    return typeof x === "object" && x !== null && !Array.isArray(x);
}
/** Python truthiness for JSON values. */
function truthy(x) {
    if (x === null || x === undefined || x === false || x === 0 || x === "")
        return false;
    if (Array.isArray(x))
        return x.length > 0;
    if (isDict(x))
        return Object.keys(x).length > 0;
    return true;
}
/** dict.get(key): throws TypeError (like AttributeError) when obj is not a dict. Missing -> undefined. */
function get(obj, key) {
    if (!isDict(obj)) {
        throw new TypeError(`'${pyTypeName(obj)}' object has no attribute 'get'`);
    }
    return Object.hasOwn(obj, key) ? obj[key] : undefined;
}
/** dict.get(key, default): a present key with a null value returns null (Python None). */
function getOr(obj, key, dflt) {
    const v = get(obj, key);
    return v === undefined ? dflt : v;
}
/** `x or {}` / `x or []`. */
function or(x, dflt) {
    return truthy(x) ? x : dflt;
}
/** `for item in (x or [])`: lists as is, dict -> keys, str -> characters, other truthy values -> TypeError. */
function pyIter(x) {
    if (!truthy(x))
        return [];
    if (Array.isArray(x))
        return x;
    if (typeof x === "string")
        return Array.from(x);
    if (isDict(x))
        return Object.keys(x);
    throw new TypeError(`'${pyTypeName(x)}' object is not iterable`);
}
function pyTypeName(x) {
    if (x === null || x === undefined)
        return "NoneType";
    if (typeof x === "boolean")
        return "bool";
    if (typeof x === "number")
        return Number.isInteger(x) ? "int" : "float";
    if (typeof x === "string")
        return "str";
    if (Array.isArray(x))
        return "list";
    return "dict";
}
function pyRepr(x) {
    if (typeof x === "string") {
        const body = x.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n")
            .replace(/\r/g, "\\r").replace(/\t/g, "\\t");
        return `'${body}'`;
    }
    return pyStr(x);
}
/** Python str() for JSON values (floats and nested reprs are approximations). */
function pyStr(x) {
    if (typeof x === "string")
        return x;
    if (x === null || x === undefined)
        return "None";
    if (x === true)
        return "True";
    if (x === false)
        return "False";
    if (typeof x === "number") {
        if (Number.isNaN(x))
            return "nan";
        if (x === Infinity)
            return "inf";
        if (x === -Infinity)
            return "-inf";
        return String(x);
    }
    if (Array.isArray(x))
        return `[${x.map(pyRepr).join(", ")}]`;
    if (isDict(x))
        return `{${Object.entries(x).map(([k, v]) => `${pyRepr(k)}: ${pyRepr(v)}`).join(", ")}}`;
    return String(x);
}
/** "\n".join(parts): every part must be a string (TypeError otherwise, like Python). */
function pyJoin(parts, sep) {
    for (const p of parts) {
        if (typeof p !== "string")
            throw new TypeError(`sequence item: expected str instance, ${pyTypeName(p)} found`);
    }
    return parts.join(sep);
}
/** len() in code points (Python), not UTF-16 units. */
function cpLen(s) {
    let n = 0;
    for (const _ of s)
        n++;
    return n;
}
/** s[:n] in code points. */
function cpSlice(s, n) {
    let out = "";
    let i = 0;
    for (const ch of s) {
        if (i++ >= n)
            break;
        out += ch;
    }
    return out;
}
/** Compare strings by code point (Python's sort order), not by UTF-16 unit. */
function cmpCodePoints(a, b) {
    const ia = a[Symbol.iterator]();
    const ib = b[Symbol.iterator]();
    for (;;) {
        const x = ia.next();
        const y = ib.next();
        if (x.done && y.done)
            return 0;
        if (x.done)
            return -1;
        if (y.done)
            return 1;
        const cx = x.value.codePointAt(0) ?? 0;
        const cy = y.value.codePointAt(0) ?? 0;
        if (cx !== cy)
            return cx < cy ? -1 : 1;
    }
}
// Python str.isspace() characters (used by str.strip() and by `\s` in str patterns).
exports.PY_SPACE_CHARS = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const STRIP_RE = new RegExp(`^[${exports.PY_SPACE_CHARS}]+|[${exports.PY_SPACE_CHARS}]+$`, "gu");
/** str.strip() with Python's whitespace set. */
function pyStrip(s) {
    return s.replace(STRIP_RE, "");
}
const ND = /^\p{Nd}$/u;
function isNd(cp) {
    return ND.test(String.fromCodePoint(cp));
}
/**
 * Value of a Unicode decimal digit (category Nd). Unicode guarantees that decimal digits are
 * encoded in contiguous runs of ten, 0 to 9, so the value is the distance from the start of the
 * contiguous Nd region modulo 10.
 */
function digitValue(ch) {
    const cp = ch.codePointAt(0) ?? 0;
    let k = 0;
    while (k < cp && isNd(cp - k - 1))
        k++;
    return k % 10;
}
/** Replace every Unicode decimal digit with its ASCII digit. */
function ndToAscii(s) {
    return s.replace(/\p{Nd}/gu, (d) => String(digitValue(d)));
}
const INT_RE = /^[+-]?\p{Nd}+(?:_\p{Nd}+)*$/u;
/** Python int(str) for base 10: returns null where Python raises ValueError. */
function pyIntStr(s) {
    const t = pyStrip(s);
    if (!INT_RE.test(t))
        return null;
    return BigInt(ndToAscii(t).replace(/_/g, ""));
}
const FLOAT_RE = /^[+-]?(?:\p{Nd}(?:_?\p{Nd})*(?:\.(?:\p{Nd}(?:_?\p{Nd})*)?)?|\.\p{Nd}(?:_?\p{Nd})*)(?:[eE][+-]?\p{Nd}(?:_?\p{Nd})*)?$/u;
/**
 * Python float(x): returns null where Python raises ValueError, throws TypeError where Python
 * raises TypeError (lists, dicts, None).
 */
function pyFloat(x) {
    if (typeof x === "number")
        return x;
    if (typeof x === "boolean")
        return x ? 1 : 0;
    if (typeof x !== "string")
        throw new TypeError(`float() argument must be a string or a real number, not '${pyTypeName(x)}'`);
    const t = pyStrip(x);
    const special = /^([+-]?)(inf|infinity|nan)$/i.exec(t);
    if (special) {
        if ((special[2] ?? "").toLowerCase() === "nan")
            return NaN;
        return special[1] === "-" ? -Infinity : Infinity;
    }
    if (!FLOAT_RE.test(t))
        return null;
    return Number(ndToAscii(t).replace(/_/g, ""));
}
/** urllib.parse.quote(s) with the default safe="/". */
function pyQuote(s) {
    if (typeof s !== "string")
        throw new TypeError("quote() doesn't support this type");
    if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s))
        throw new TypeError("quote() cannot encode lone surrogates");
    let out = "";
    for (const b of new TextEncoder().encode(s)) {
        const c = String.fromCharCode(b);
        out += /[A-Za-z0-9_.~/-]/.test(c) ? c : "%" + b.toString(16).toUpperCase().padStart(2, "0");
    }
    return out;
}
/** ASCII 0-9 only (Unicode digits such as "²" or "٣" are refused). */
function asciiDigits(s) {
    return /^[0-9]+$/.test(s);
}
