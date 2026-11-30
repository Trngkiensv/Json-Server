'use strict';

const { RE2JS } = require('re2js');
const { JSONPath } = require('jsonpath-plus');
const { DOMParser } = require('@xmldom/xmldom');
const xpath = require('xpath');

const LIMITS = Object.freeze({ maxDepth: 4, maxConditions: 50, maxRulesPerResponse: 10, maxPropertyLength: 300, maxValueLength: 1000, maxRegexLength: 300, maxBodyBytes: 102400, maxXmlNodes: 3000, maxSelectedValues: 500 });
const SOURCES = Object.freeze(['body', 'query', 'params', 'header', 'jsonpath', 'xml', 'xpath']);
const COMPARATORS = Object.freeze(['equal', 'notEqual', 'includes', 'contains', 'notContains', 'startsWith', 'endsWith', 'regex', 'gt', 'gte', 'lt', 'lte', 'exists', 'notExists']);
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const numeric = new Set(['gt', 'gte', 'lt', 'lte']);
const own = (value, key) => value !== null && (typeof value === 'object' || typeof value === 'string') && Object.hasOwn(value, key);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const regexCache = new Map();
const xpathCache = new Map();

function cached(cache, key, factory) {
  if (cache.has(key)) return cache.get(key);
  const result = factory();
  if (cache.size >= 200) cache.delete(cache.keys().next().value);
  cache.set(key, result);
  return result;
}
function compileRegex(pattern) {
  if (pattern.length > LIMITS.maxRegexLength) throw new Error('Regex is too long.');
  return cached(regexCache, pattern, () => {
    const expression = RE2JS.compile(pattern);
    if (expression.programSize() > 1000) throw new Error('Regex is too complex.');
    return expression;
  });
}
// Property navigation never reads inherited members or interprets JavaScript.
function propertyParts(property) {
  if (typeof property !== 'string' || !property.length) return null;
  const parts = [];
  let offset = 0;
  while (offset < property.length) {
    const rest = property.slice(offset);
    const match = (offset === 0 ? /^[A-Za-z_$][\w$-]*/ : /^\.([A-Za-z_$][\w$-]*)/).exec(rest);
    if (match) { parts.push(offset === 0 ? match[0] : match[1]); offset += match[0].length; continue; }
    const bracket = /^\[(?:(\d+)|'([^'\\]+)'|"([^"\\]+)")\]/.exec(rest);
    if (!bracket || !parts.length) return null;
    parts.push(bracket[1] ?? bracket[2] ?? bracket[3]); offset += bracket[0].length;
  }
  return parts.some((part) => FORBIDDEN.has(part)) ? null : parts;
}
function readProperty(value, property) {
  const parts = propertyParts(property);
  if (!parts) return { values: [], valid: true };
  for (const part of parts) {
    if (!own(value, part)) return { values: [], valid: true };
    value = value[part];
  }
  return { values: [value], valid: true };
}
function validJsonPath(property) {
  if (!property.startsWith('$')) return false;
  let remaining = property.slice(1), count = 0;
  while (remaining.length) {
    const match = /^(?:\.{1,2}([A-Za-z_$][\w$-]*|\*)|\[(?:(\d+|\*)|'([^'\\]+)'|"([^"\\]+)")\])/.exec(remaining);
    if (!match || ++count > 30 || FORBIDDEN.has(match[1] ?? match[2] ?? match[3] ?? match[4])) return false;
    remaining = remaining.slice(match[0].length);
  }
  return true;
}
// A bounded XPath location-path subset: node/attribute names, *, text(), and
// numeric or literal equality predicates. XPath is evaluated by the library.
function validXPath(property) {
  if (!/^\/{1,2}/.test(property)) return false;
  let remaining = property.replace(/^\/{1,2}/, ''), count = 0;
  while (remaining.length) {
    const step = /^(?:text\(\)|@?[A-Za-z_][\w.:-]*|\*)(?:\[(?:[1-9]\d{0,3}|(?:text\(\)|@?[A-Za-z_][\w.:-]*)\s*=\s*(?:'[^']*'|"[^"]*"))\])?/.exec(remaining);
    if (!step || ++count > 20) return false;
    remaining = remaining.slice(step[0].length);
    if (!remaining.length) return true;
    if (!remaining.startsWith('/') || remaining.startsWith('//')) return false;
    remaining = remaining.slice(1);
    if (!remaining.length) return false;
  }
  return false;
}
function compileXPath(property) {
  return cached(xpathCache, property, () => xpath.parse(property));
}
function validateRules(responses) {
  const errors = [], ids = new Set();
  let conditionCount = 0;
  function validateGroup(group, depth) {
    if (!object(group) || !['AND', 'OR'].includes(group.operator) || !Array.isArray(group.conditions) || !group.conditions.length || depth > LIMITS.maxDepth) {
      errors.push('Rule groups need AND/OR and at least one condition; maximum depth is 4.'); return;
    }
    if (group.conditions.length > LIMITS.maxConditions) { errors.push('Too many conditions in a group.'); return; }
    for (const condition of group.conditions) {
      if (object(condition) && Object.hasOwn(condition, 'operator')) { validateGroup(condition, depth + 1); continue; }
      conditionCount++;
      if (!object(condition) || !SOURCES.includes(condition.source) || !COMPARATORS.includes(condition.comparator)) { errors.push('Unknown rule source or comparator.'); continue; }
      if (typeof condition.property !== 'string' || !condition.property.length || condition.property.length > LIMITS.maxPropertyLength) { errors.push('Rule property needs 1–300 characters.'); continue; }
      if (typeof condition.value !== 'string' || condition.value.length > LIMITS.maxValueLength) { errors.push('Rule value must be a string up to 1000 characters.'); continue; }
      const { source, property, comparator, value } = condition;
      if (['body', 'query', 'params'].includes(source) && !propertyParts(property)) errors.push('Invalid or unsafe property path.');
      if (source === 'header' && (!/^[!#$%&'*+\-.^_\x60|~0-9A-Za-z]+$/.test(property) || FORBIDDEN.has(property.toLowerCase()))) errors.push('Invalid header name.');
      if (source === 'jsonpath' && !validJsonPath(property)) errors.push('JSON path supports properties, indexes, wildcards, and recursive descent; scripts and filters are disabled.');
      if (source === 'xml' && !/^[A-Za-z_][\w.:-]*$/.test(property)) errors.push('Invalid XML tag name.');
      if (source === 'xpath') {
        if (!validXPath(property)) errors.push('XPath must be a location path with optional indexes or literal equality predicates.');
        else try { compileXPath(property); } catch { errors.push('Invalid XPath expression.'); }
      }
      if (numeric.has(comparator) && (value.trim() === '' || !Number.isFinite(Number(value)))) errors.push('Numeric comparator needs a finite numeric value.');
      if (comparator === 'regex') try { compileRegex(value); } catch { errors.push('Invalid or unsupported RE2 regular expression (maximum 300 characters).'); }
    }
  }
  for (const response of responses) {
    if (!object(response) || response.rules === undefined) continue;
    if (!Array.isArray(response.rules) || response.rules.length > LIMITS.maxRulesPerResponse) { errors.push('Each response supports at most 10 rules.'); continue; }
    for (const rule of response.rules) {
      if (!object(rule)) { errors.push('Rule must be an object.'); continue; }
      if (typeof rule.id !== 'string' || !rule.id.trim() || rule.id.length > 100 || ids.has(rule.id)) errors.push('Rule IDs must be unique within the endpoint (1–100 characters).');
      ids.add(rule.id);
      if (typeof rule.name !== 'string' || !rule.name.trim() || rule.name.length > 100) errors.push('Rule name needs 1–100 characters.');
      if (typeof rule.enabled !== 'boolean') errors.push('Rule enabled must be boolean.');
      validateGroup(rule.conditions, 1);
    }
  }
  if (conditionCount > LIMITS.maxConditions) errors.push('Each endpoint supports at most 50 rule conditions.');
  return errors;
}
function requestContext(req, params) {
  let xml, checkedXml = false, bodySafe;
  function safeBody() {
    if (bodySafe === undefined) {
      try { bodySafe = Buffer.byteLength(typeof req.body === 'string' ? req.body : JSON.stringify(req.body) ?? '') <= LIMITS.maxBodyBytes; } catch { bodySafe = false; }
    }
    return bodySafe;
  }
  function xmlDocument() {
    if (checkedXml) return xml;
    checkedXml = true;
    if (typeof req.body !== 'string' || !safeBody() || !req.is(['application/xml', 'text/xml', 'application/*+xml']) || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(req.body)) return undefined;
    try {
      xml = new DOMParser({ onError() { throw new Error('Malformed XML.'); } }).parseFromString(req.body, 'application/xml');
      let nodes = 0;
      const pending = [xml];
      while (pending.length) {
        const node = pending.pop();
        if (++nodes > LIMITS.maxXmlNodes) throw new Error('XML has too many nodes.');
        for (let child = node.firstChild; child; child = child.nextSibling) pending.push(child);
      }
      if (!xml.documentElement) xml = undefined;
    } catch { xml = undefined; }
    return xml;
  }
  return { req, params, safeBody, xmlDocument };
}
function valuesFor(condition, context) {
  const { source, property } = condition, { req, params } = context;
  if (source === 'body') return context.safeBody() && typeof req.body !== 'string' ? readProperty(req.body, property) : { values: [], valid: false };
  if (source === 'query' || source === 'params') {
    const input = source === 'query' ? req.query : params;
    if (own(input, property) && !FORBIDDEN.has(property)) return { values: [input[property]], valid: true };
    return readProperty(input, property);
  }
  if (source === 'header') return { values: own(req.headers, property.toLowerCase()) ? [req.headers[property.toLowerCase()]] : [], valid: true };
  if (source === 'jsonpath') {
    if (!context.safeBody() || typeof req.body === 'string') return { values: [], valid: false };
    try {
      let matches = 0;
      const values = JSONPath({ path: property, json: req.body, eval: false, wrap: true, callback() { if (++matches > LIMITS.maxSelectedValues) throw new Error('Too many JSON path results.'); } });
      return { values, valid: true };
    } catch { return { values: [], valid: false }; }
  }
  const doc = context.xmlDocument();
  if (!doc) return { values: [], valid: false };
  try {
    const nodes = source === 'xml' ? Array.from(doc.getElementsByTagName(property)) : compileXPath(property).select({ node: doc });
    if (nodes.length > LIMITS.maxSelectedValues) return { values: [], valid: false };
    return { values: nodes.map((node) => node.nodeType === 2 ? node.value : node.textContent), valid: true };
  } catch { return { values: [], valid: false }; }
}
function scalar(value) {
  if (value === null) return 'null';
  return ['string', 'number', 'boolean'].includes(typeof value) ? String(value) : undefined;
}
function comparison(actual, comparator, expected) {
  const value = scalar(actual);
  if (comparator === 'includes') return Array.isArray(actual) ? actual.some((entry) => scalar(entry) === expected) : typeof actual === 'string' && actual.includes(expected);
  if (numeric.has(comparator)) {
    if (!['number', 'string'].includes(typeof actual) || String(actual).trim() === '') return false;
    const left = Number(actual), right = Number(expected);
    if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
    return { gt: left > right, gte: left >= right, lt: left < right, lte: left <= right }[comparator];
  }
  if (value === undefined) return false;
  switch (comparator) {
    case 'equal': case 'notEqual': return value === expected;
    case 'contains': case 'notContains': return value.includes(expected);
    case 'startsWith': return value.startsWith(expected);
    case 'endsWith': return value.endsWith(expected);
    case 'regex': return compileRegex(expected).matcher(value).find();
    default: return false;
  }
}
function matchesCondition(condition, context) {
  const result = valuesFor(condition, context);
  if (!result.valid) return false;
  if (condition.comparator === 'exists') return result.values.length > 0;
  if (condition.comparator === 'notExists') return result.values.length === 0;
  if (!result.values.length) return false;
  const match = result.values.some((value) => comparison(value, condition.comparator, condition.value));
  return ['notEqual', 'notContains'].includes(condition.comparator) ? !match : match;
}
function matchesGroup(group, context) {
  const matches = (condition) => condition.operator ? matchesGroup(condition, context) : matchesCondition(condition, context);
  return group.operator === 'AND' ? group.conditions.every(matches) : group.conditions.some(matches);
}
function selectResponse(endpoint, req, params) {
  const fallback = endpoint.responses.find((entry) => entry.id === endpoint.defaultResponseId);
  const context = requestContext(req, params);
  for (const response of endpoint.responses) {
    if (response.id === endpoint.defaultResponseId) continue;
    for (const rule of response.rules || []) {
      if (rule.enabled && matchesGroup(rule.conditions, context)) return { response, ruleId: rule.id };
    }
  }
  return { response: fallback, ruleId: null };
}
function catalog() {
  return { sources: SOURCES, comparators: COMPARATORS, limits: LIMITS, regexEngine: 'RE2', jsonPath: 'Properties, indexes, quoted keys, wildcards, recursive descent; evaluation disabled.', xpath: 'Location paths with optional leading //, attributes, text(), indexes, and literal equality predicates.', selection: 'First matching enabled rule on a non-default response wins; the default response is the unconditional fallback.' };
}

module.exports = { validateRules, selectResponse, catalog, propertyParts, validJsonPath, validXPath, LIMITS };
