import { escapeHtml } from '../src/templates.mjs';
import { decodePandocText } from './html-entities.mjs';

const controls = new Set('break case continue default discard do else for if return switch while'.split(' '));
const keywords = new Set('bool class column_major const enum extern groupshared in inline inout interface namespace out precise register row_major shared snorm static struct typedef uniform unorm volatile'.split(' '));
const shaderLabWords = new Set('Shader Properties SubShader Pass Tags LOD Name UsePass GrabPass Fallback CustomEditor Category Cull ZWrite ZTest ColorMask Blend BlendOp Offset Stencil Ref Comp ReadMask WriteMask Fail ZFail HLSLPROGRAM ENDHLSL HLSLINCLUDE CGPROGRAM ENDCG CGINCLUDE 2D 3D Cube Range Int Float Color Vector'.split(' '));
const shaderTypes = /^(?:(?:bool|int|uint|dword|half|float|double|min(?:10|12|16)(?:float|int|uint))(?:[1-4](?:x[1-4])?)?|(?:u?int|float)(?:16|32|64)_t(?:[1-4](?:x[1-4])?)?|(?:RW)?(?:Texture(?:1D|2D|2DMS|3D|Cube)(?:Array)?|(?:Structured|ByteAddress)?Buffer)|(?:Append|Consume)StructuredBuffer|Sampler(?:Comparison)?State|matrix|vector|void|cbuffer|tbuffer)$/;
const token = /(?<directive>^[\t ]*\#[\t ]*[A-Za-z_]+)|(?<comment>\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$))|(?<string>"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*')|\b(?<number>0[xX][0-9a-fA-F]+[uUlL]*|\d+(?:\.\d*)?(?:[eE][+-]?\d+)?[uUlLfFhH]*)\b|(?<![\w.])(?<decimal>\.\d+(?:[eE][+-]?\d+)?[fFhH]?)\b|\b(?<word>[A-Za-z_][\w]*)\b/gm;

function tokenClass(match, source, shaderLab) {
  const { directive, comment, string, number, decimal, word } = match.groups;
  if (directive) return 'pp';
  if (comment) return 'co';
  if (string) return 'st';
  if (number || decimal) return 'dv';
  if (controls.has(word)) return 'cf';
  if (shaderTypes.test(word)) return 'dt';
  if (keywords.has(word) || (shaderLab && shaderLabWords.has(word))) return 'kw';
  if (/^(?:SV_[A-Za-z0-9_]+|(?:TEXCOORD|COLOR|POSITION|NORMAL|TANGENT)\d*)$/.test(word)) return 'at';
  if (/^\s*\(/.test(source.slice(match.index + match[0].length))) return 'fu';
  return '';
}

function highlightSource(source, shaderLab) {
  let html = '', offset = 0;
  for (const match of source.matchAll(token)) {
    const style = tokenClass(match, source, shaderLab);
    const escaped = escapeHtml(match[0]);
    html += escapeHtml(source.slice(offset, match.index));
    html += style ? `<span class="${style}">${escaped}</span>` : escaped;
    offset = match.index + match[0].length;
  }
  return html + escapeHtml(source.slice(offset));
}

// Pandoc emits a plain <pre class="hlsl"><code> for unknown languages. Only
// replace those plain blocks, leaving native Pandoc highlighting untouched.
export function highlightShaderBlocks(html) {
  return html.replace(/(<pre\b[^>]*\bclass="([^"]+)"[^>]*>)(<code(?:\s[^>]*)?>)([^<]*)(<\/code><\/pre>)/g,
    (block, pre, classes, code, text, close) => {
      const language = classes.toLowerCase().split(/\s+/).find(name => ['hlsl', 'cg', 'cginc', 'shaderlab'].includes(name));
      if (!language) return block;
      return pre + code + highlightSource(decodePandocText(text), language === 'shaderlab') + close;
    });
}
