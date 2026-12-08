import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const source=html.match(/var LANGS = \[[\s\S]+?(?=\/\/ アドレスの指定)/u)?.[0];
assert.ok(source);
const resolve=runInNewContext(source+'\nfromLocale');
for(const [input,expected] of [["zh-Hans-HK","zh-Hans"],["zh-Hans-CN-x-hant","zh-Hans"],["zh-x-hant","zh-Hans"],["zh-CN-x-mo","zh-Hans"],["zh_Hant_CN","zh-Hant"],["zh-TW","zh-Hant"],["pt-PT","pt-BR"],["fr-CA","fr"],["zh--HK",null],[null,null]]) {
  test('language tag '+String(input),()=>assert.equal(resolve(input),expected));
}
