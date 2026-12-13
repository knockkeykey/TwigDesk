import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';
const { outputFiles } = await build({ entryPoints: ['src/shared/runtime.ts'], bundle: true, write: false, platform: 'node', format: 'iife', globalName: 'runtime' });
for (const accepted of [false, true]) test(`a failed safety snapshot is bypassed only after an explicit choice (accepted=${accepted})`, async () => {
  const calls = [], prompts = [];
  const ctx = vm.createContext({ chrome: { runtime: { sendMessage: async msg => {
    calls.push(structuredClone(msg));
    return msg.skipSafetySnapshot ? { ok: true } : { ok: false, snapshotBlocked: true, error: '快照空间不足' };
  } } }, window: { confirm: prompt => { prompts.push(prompt); return accepted; } } });
  vm.runInContext(outputFiles[0].text, ctx);
  const request = { type: 'DELETE_WORKSPACE', workspaceId: 'precious' };
  const result = await ctx.runtime.sendMessage(request);
  assert.equal(result.ok, accepted); assert.equal(prompts.length, 1);
  assert.match(prompts[0], /没有新增恢复点/); assert.equal(calls.length, accepted ? 2 : 1);
  assert.equal('skipSafetySnapshot' in request, false);
  if (accepted) assert.deepEqual(calls[1], { ...request, skipSafetySnapshot: true });
});
