export type Dict = Record<string, unknown>;
/** A plain JSON object (Python dict). Arrays and null are not dicts. */
export declare function isDict(x: unknown): x is Dict;
/** Python truthiness for JSON values. */
export declare function truthy(x: unknown): boolean;
/** dict.get(key): throws TypeError (like AttributeError) when obj is not a dict. Missing -> undefined. */
export declare function get(obj: unknown, key: string): unknown;
/** dict.get(key, default): a present key with a null value returns null (Python None). */
export declare function getOr(obj: unknown, key: string, dflt: unknown): unknown;
/** `x or {}` / `x or []`. */
export declare function or(x: unknown, dflt: unknown): unknown;
/** `for item in (x or [])`: lists as is, dict -> keys, str -> characters, other truthy values -> TypeError. */
export declare function pyIter(x: unknown): unknown[];
export declare function pyTypeName(x: unknown): string;
/** Python str() for JSON values (floats and nested reprs are approximations). */
export declare function pyStr(x: unknown): string;
/** "\n".join(parts): every part must be a string (TypeError otherwise, like Python). */
export declare function pyJoin(parts: unknown[], sep: string): string;
/** len() in code points (Python), not UTF-16 units. */
export declare function cpLen(s: string): number;
/** s[:n] in code points. */
export declare function cpSlice(s: string, n: number): string;
/** Compare strings by code point (Python's sort order), not by UTF-16 unit. */
export declare function cmpCodePoints(a: string, b: string): number;
export declare const PY_SPACE_CHARS = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
/** str.strip() with Python's whitespace set. */
export declare function pyStrip(s: string): string;
/**
 * Value of a Unicode decimal digit (category Nd). Unicode guarantees that decimal digits are
 * encoded in contiguous runs of ten, 0 to 9, so the value is the distance from the start of the
 * contiguous Nd region modulo 10.
 */
export declare function digitValue(ch: string): number;
/** Replace every Unicode decimal digit with its ASCII digit. */
export declare function ndToAscii(s: string): string;
/** Python int(str) for base 10: returns null where Python raises ValueError. */
export declare function pyIntStr(s: string): bigint | null;
/**
 * Python float(x): returns null where Python raises ValueError, throws TypeError where Python
 * raises TypeError (lists, dicts, None).
 */
export declare function pyFloat(x: unknown): number | null;
/** urllib.parse.quote(s) with the default safe="/". */
export declare function pyQuote(s: unknown): string;
/** ASCII 0-9 only (Unicode digits such as "²" or "٣" are refused). */
export declare function asciiDigits(s: string): boolean;
