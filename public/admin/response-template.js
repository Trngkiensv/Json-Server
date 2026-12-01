(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ResponseTemplate = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const LIMITS = Object.freeze({ maxBytes: 262144, maxDepth: 100, maxTokens: 2000, maxPathLength: 500, cacheSize: 50 });
  const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
  const SOURCES = new Set(['body', 'params', 'query']);
  const cache = new Map();
  const recognized = (expression) => /^(?:body|params|query)(?=$|[^\w$-])/.test(expression);

  function error(message, offset) {
    return new SyntaxError(message + (Number.isInteger(offset) ? ' (position ' + offset + ')' : ''));
  }

  // This grammar reads property names, never JavaScript expressions or inherited members.
  function pathParts(expression) {
    if (expression.length > LIMITS.maxPathLength) throw error('Placeholder path is too long.');
    const source = /^[A-Za-z_$][\w$-]*/.exec(expression)?.[0];
    if (!SOURCES.has(source)) throw error('Placeholder source must be body, params, or query.');
    const parts = [];
    let offset = source.length;
    while (offset < expression.length) {
      if (expression[offset] === '.') {
        const match = /^[A-Za-z_$][\w$-]*/.exec(expression.slice(offset + 1));
        if (!match) throw error('Invalid placeholder property path: ' + expression);
        parts.push(match[0]); offset += match[0].length + 1;
      } else if (expression[offset] === '[') {
        offset++;
        while (/\s/.test(expression[offset] || '') && offset < expression.length) offset++;
        const quote = expression[offset];
        let property;
        if (quote === '"' || quote === "'") {
          const start = offset++;
          let closed = false;
          while (offset < expression.length) {
            if (expression[offset] === '\\') { offset += 2; continue; }
            if (expression[offset++] === quote) { closed = true; break; }
          }
          if (!closed) throw error('Unclosed quoted placeholder property.');
          const literal = expression.slice(start, offset);
          if (quote === '"') {
            try { property = JSON.parse(literal); } catch { throw error('Invalid quoted placeholder property.'); }
          } else {
            // Single quotes are permitted for property names only, with escaped quotes/backslashes.
            const interior = literal.slice(1, -1);
            if (/\\(?!['\\])/.test(interior) || /[\u0000-\u001f]/.test(interior)) throw error('Invalid quoted placeholder property.');
            property = interior.replace(/\\(['\\])/g, '$1');
          }
        } else {
          const match = /^(?:0|[1-9]\d*)/.exec(expression.slice(offset));
          if (!match) throw error('Bracket properties need an array index or a quoted key.');
          property = match[0]; offset += property.length;
        }
        while (/\s/.test(expression[offset] || '') && offset < expression.length) offset++;
        if (expression[offset++] !== ']') throw error('Unclosed placeholder property bracket.');
        parts.push(property);
      } else throw error('Invalid placeholder property path: ' + expression);
      if (parts.length > LIMITS.maxDepth) throw error('Placeholder property path is too deep.');
    }
    if (parts.some((part) => FORBIDDEN.has(part))) throw error('Prototype properties are not allowed in placeholders.');
    return { source, parts };
  }

  function addToken(state) {
    state.tokens++;
    if (state.tokens > LIMITS.maxTokens) throw error('Too many response placeholders.');
  }

  function tokenEnd(value, start) {
    let quote = null, brackets = 0;
    for (let offset = start; offset < value.length - 1; offset++) {
      const character = value[offset];
      if (quote) {
        if (character === '\\') offset++;
        else if (character === quote) quote = null;
      } else if (brackets && (character === '"' || character === "'")) quote = character;
      else if (character === '[') brackets++;
      else if (character === ']') brackets = Math.max(0, brackets - 1);
      else if (character === '}' && value[offset + 1] === '}') return offset;
    }
    return -1;
  }

  function stringParts(value, state) {
    const parts = [];
    let offset = 0, start;
    while ((start = value.indexOf('{{', offset)) !== -1) {
      const end = tokenEnd(value, start + 2);
      const expression = value.slice(start + 2, end === -1 ? undefined : end).trim();
      if (end === -1) {
        if (recognized(expression)) throw error('Unclosed response placeholder.');
        break;
      }
      if (recognized(expression)) {
        parts.push(value.slice(offset, start), pathParts(expression));
        addToken(state);
      } else parts.push(value.slice(offset, end + 2));
      offset = end + 2;
    }
    parts.push(value.slice(offset));
    return parts;
  }

  function compile(source) {
    if (typeof source !== 'string') throw error('Response template must be a string.');
    if (source.length > LIMITS.maxBytes || new TextEncoder().encode(source).length > LIMITS.maxBytes) throw error('Response template exceeds 256 KiB.');
    if (cache.has(source)) return cache.get(source);
    const state = { offset: 0, tokens: 0, hasRawTokens: false };
    const whitespace = () => { while (/[\t\n\r ]/.test(source[state.offset] || '') && state.offset < source.length) state.offset++; };
    const fail = (message) => { throw error(message, state.offset); };
    function quoted() {
      const start = state.offset++;
      while (state.offset < source.length) {
        const character = source[state.offset++];
        if (character === '\\') { state.offset++; continue; }
        if (character === '"') {
          try { return JSON.parse(source.slice(start, state.offset)); }
          catch { fail('Invalid JSON string.'); }
        }
      }
      fail('Unclosed JSON string.');
    }
    function value(depth) {
      whitespace();
      if (depth > LIMITS.maxDepth) fail('Response template is nested too deeply.');
      if (source.startsWith('{{', state.offset)) {
        const end = tokenEnd(source, state.offset + 2);
        if (end === -1) fail('Unclosed response placeholder.');
        const expression = source.slice(state.offset + 2, end).trim();
        const path = pathParts(expression);
        state.offset = end + 2; addToken(state); state.hasRawTokens = true;
        return { kind: 'token', expression, path };
      }
      const character = source[state.offset];
      if (character === '"') {
        const result = quoted();
        return { kind: 'string', value: result, parts: stringParts(result, state) };
      }
      if (character === '[') {
        state.offset++; whitespace();
        const entries = [];
        if (source[state.offset] === ']') { state.offset++; return { kind: 'array', entries }; }
        while (true) {
          entries.push(value(depth + 1)); whitespace();
          if (source[state.offset] === ']') { state.offset++; return { kind: 'array', entries }; }
          if (source[state.offset++] !== ',') fail('Expected a comma or closing array bracket.');
        }
      }
      if (character === '{') {
        state.offset++; whitespace();
        const entries = [];
        if (source[state.offset] === '}') { state.offset++; return { kind: 'object', entries }; }
        while (true) {
          whitespace();
          if (source[state.offset] !== '"') fail('JSON object keys must be quoted; placeholders are only allowed in values.');
          const key = quoted(); whitespace();
          if (source[state.offset++] !== ':') fail('Expected a colon after the object key.');
          entries.push([key, value(depth + 1)]); whitespace();
          if (source[state.offset] === '}') { state.offset++; return { kind: 'object', entries }; }
          if (source[state.offset++] !== ',') fail('Expected a comma or closing object brace.');
        }
      }
      for (const [literal, result] of [['true', true], ['false', false], ['null', null]]) {
        if (source.startsWith(literal, state.offset)) { state.offset += literal.length; return { kind: 'scalar', value: result }; }
      }
      const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(source.slice(state.offset));
      if (number) { state.offset += number[0].length; return { kind: 'scalar', value: Number(number[0]) }; }
      fail('Expected a JSON value or a response placeholder.');
    }
    const ast = value(0); whitespace();
    if (state.offset !== source.length) fail('Unexpected content after the JSON value.');
    const result = { ast, hasRawTokens: state.hasRawTokens, isTemplate: state.tokens > 0 };
    if (cache.size >= LIMITS.cacheSize) cache.delete(cache.keys().next().value);
    cache.set(source, result);
    return result;
  }

  function lookup(context, path) {
    let result = context && Object.hasOwn(context, path.source) ? context[path.source] : undefined;
    for (const part of path.parts) {
      if (result === null || result === undefined || !['object', 'string'].includes(typeof result) || !Object.hasOwn(result, part)) return undefined;
      result = result[part];
    }
    return result;
  }
  function asText(value) {
    if (value === undefined) return '';
    if (value !== null && typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }
  const renderParts = (parts, context) => parts.map((part) => typeof part === 'string' ? part : asText(lookup(context, part))).join('');
  function evaluate(node, context, interpolate) {
    if (node.kind === 'token') return lookup(context, node.path) ?? null;
    if (node.kind === 'string') return interpolate ? renderParts(node.parts, context) : node.value;
    if (node.kind === 'array') return node.entries.map((entry) => evaluate(entry, context, interpolate));
    if (node.kind === 'object') return Object.fromEntries(node.entries.map(([key, entry]) => [key, evaluate(entry, context, interpolate)]));
    return node.value;
  }
  function parse(source) {
    const compiled = compile(source);
    return { value: compiled.hasRawTokens ? null : evaluate(compiled.ast, {}, false), hasRawTokens: compiled.hasRawTokens, isTemplate: compiled.isTemplate };
  }
  function formatNode(node, depth) {
    const indent = '  '.repeat(depth), innerIndent = indent + '  ';
    if (node.kind === 'token') return '{{' + node.expression + '}}';
    if (node.kind === 'string' || node.kind === 'scalar') return JSON.stringify(node.value);
    if (node.kind === 'array') return node.entries.length ? '[\n' + node.entries.map((entry) => innerIndent + formatNode(entry, depth + 1)).join(',\n') + '\n' + indent + ']' : '[]';
    return node.entries.length ? '{\n' + node.entries.map(([key, entry]) => innerIndent + JSON.stringify(key) + ': ' + formatNode(entry, depth + 1)).join(',\n') + '\n' + indent + '}' : '{}';
  }
  function visitJson(value, visitor, depth) {
    if (depth > LIMITS.maxDepth) throw error('Response JSON is nested too deeply.');
    if (typeof value === 'string') return visitor(value);
    if (Array.isArray(value)) return value.map((entry) => visitJson(entry, visitor, depth + 1));
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, visitJson(entry, visitor, depth + 1)]));
    return value;
  }
  function renderJson(value, context) {
    const state = { tokens: 0 };
    return visitJson(value, (entry) => renderParts(stringParts(entry, state), context || {}), 0);
  }
  function validateJson(value) {
    const state = { tokens: 0 };
    visitJson(value, (entry) => { stringParts(entry, state); return entry; }, 0);
    return true;
  }
  return Object.freeze({ LIMITS, parse, validate: (source) => { compile(source); return true; }, validateJson, format: (source) => formatNode(compile(source).ast, 0), render: (source, context) => evaluate(compile(source).ast, context || {}, true), renderJson });
});
