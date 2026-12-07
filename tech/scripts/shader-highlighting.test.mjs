import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeHtml } from '../src/templates.mjs';
import { decodePandocText } from './html-entities.mjs';
import { highlightShaderBlocks } from './shader-highlighting.mjs';

test('Pandoc text entities decode once, including TeX prime and numeric Unicode', () => {
  assert.equal(decodePandocText('t&#39; &lt; n&#x27; &amp;&amp; &amp;lt; &#128640;'), "t' < n' && &lt; 🚀");
  assert.equal(decodePandocText('&#0; &#x110000; &#xd800; &unknown;'), '\ufffd \ufffd \ufffd &unknown;');
});

test('plain Pandoc HLSL is tokenized without changing its text or creating active markup', () => {
  const source = '#include "Core.hlsl"\n// normal < tangent\nfloat3 NormalWS(float3 n : NORMAL) : SV_Target {\n  return n.x < .75f ? normalize(n) : float3(0, 0, 1);\n}\n/* literal <script> &lt; */';
  const html = highlightShaderBlocks(`<pre class="hlsl"><code>${escapeHtml(source)}</code></pre>`);
  for (const token of ['pp', 'co', 'dt', 'at', 'cf', 'dv', 'fu']) assert.match(html, new RegExp(`class="${token}"`));
  assert.doesNotMatch(html, /<script>/);
  assert.equal(decodePandocText(html.replace(/<\/?(?:pre|code|span)\b[^>]*>/g, '')), source);
});

test('ShaderLab gets structural tokens without changing existing GLSL or plain text', () => {
  const shader = `<pre class="shaderlab"><code>${escapeHtml('Shader "TeamHJD/Note" { SubShader { Pass { HLSLPROGRAM\nfloat4 main() : SV_Target { return 0; }\nENDHLSL } } }')}</code></pre>`;
  const glsl = '<pre class="sourceCode glsl"><code><span class="dt">vec3</span> p;</code></pre>';
  const text = '<pre class="text"><code>Shader examples</code></pre>';
  const result = highlightShaderBlocks(shader + glsl + text);
  assert.match(result, /<span class="kw">Shader<\/span>/);
  assert.match(result, /<span class="dt">float4<\/span>/);
  assert.ok(result.endsWith(glsl + text));
});
