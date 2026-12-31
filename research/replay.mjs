// Local, in-memory replay. No MCP, file, desktop or cloud providers connected.
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { Harness } from '../.runtime/server/agent/runtime.js';
const records = JSON.parse(readFileSync(new URL('./results.json',import.meta.url),'utf8'));
const turns = records.filter(x => x.mode === 'interleaved').slice(1,4);
const h = new Harness({db:':memory:', handsFree:true, timeoutMs:30000});
try {
  for(const [index, turn] of turns.entries()) {
    const id = await h.act({type:'submit',instruction:turn.asr,delegation:{voiceSessionId:'gx10:lab',delegationId:String(index)}});
    for(let attempt=0;attempt<330;attempt++) {
      const t = h.snapshot().tasks.find(x=>x.id===id);
      if (['completed','failed','cancelled'].includes(t.status)) {
        console.log(JSON.stringify({input:turn.asr,model:t.model,kind:t.turnKind,status:t.status,output:t.result??t.error}));
        break;
      }
      await delay(100);
    }
  }
} finally { await h.close(); }
