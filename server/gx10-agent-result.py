"""Install the optional, call-scoped Talker reply extension on the GX10 worker."""
import json
import os
from pathlib import Path
import shutil
import sys
import urllib.request

path = Path.home() / 'llada-live-deploy/hf/serve_web.py'
source = path.read_text()
if 'agent_result=True' in source:
    sys.exit('Already installed')


def replace(anchor, replacement):
    global source
    if source.count(anchor) != 1:
        sys.exit('Unexpected worker version: ' + anchor)
    source = source.replace(anchor, replacement)


replace('        self.turns = asyncio.Queue(maxsize=8)', '''        self.turns = asyncio.Queue(maxsize=8)
        self.agent_tasks = set()''')
replace('                    preview_only=self.delegation == "preview",', '''                    preview_only=self.delegation == "preview",
                    agent_result=True,''')
replace('            for goal in goals if self.delegation == "preview" else ():', '''            for goal in goals if self.delegation == "preview" else ():
                delegated_id = uuid.uuid4().hex
                self.agent_tasks.add(delegated_id)''')
replace('task=dict(task_id=uuid.uuid4().hex, status="preview", goal=goal)',
        'task=dict(task_id=delegated_id, status="preview", goal=goal)')
replace('            elif kind == "playback":', '''            elif kind == "agent_result":
                task_id, text = msg.get("task_id"), msg.get("text")
                if (not isinstance(task_id, str) or task_id not in self.agent_tasks
                        or not isinstance(text, str) or not 0 < len(text.strip()) <= 1200):
                    continue
                if self.turns.full():
                    await self.send("agent_result_busy", task_id=task_id)
                    continue
                fragments = queue.SimpleQueue()
                fragments.put_nowait(text.strip())
                fragments.put_nowait(None)
                lang = "chinese" if re.search(r"[一-鿿]", text) else "english"
                self.turns.put_nowait((self.playback.epoch, max(0, seq-1), fragments,
                                       lang, select_instruct([])))
                self.agent_tasks.remove(task_id)
                await self.send("agent_result_queued", task_id=task_id)
            elif kind == "playback":''')
compile(source, str(path), 'exec')
if '--install' not in sys.argv:
    sys.exit(0)
with urllib.request.urlopen('http://127.0.0.1:18884/health', timeout=4) as response:
    health = json.load(response)
if health['active'] or health['waking'] or health['status'] != 'hot_idle':
    sys.exit('Worker not idle')
backup = path.with_suffix('.py.before-agent-result')
if backup.exists():
    sys.exit('Backup already exists')
shutil.copy2(path, backup)
staged = path.with_suffix('.py.agent-stage')
with staged.open('x') as file:
    file.write(source)
os.replace(staged, path)
print('Worker updated; original:', backup)
