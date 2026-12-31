"""Run with the GX10 worker Python and the V3 native_asr module on PYTHONPATH."""
import asyncio
import json
import unittest

import numpy as np
from native_asr import NativeCall, Segmenter


class FakeVad:
    def is_speech(self, data, rate):
        return any(data)


class SegmentTests(unittest.TestCase):
    def setUp(self):
        self.vad = Segmenter()
        self.vad.vad = FakeVad()

    def feed(self, frames, level):
        return list(self.vad.feed(np.full(320 * frames, level, np.float32)))

    def test_noise_and_short_pause(self):
        self.assertEqual(self.feed(80,0), [])
        self.assertEqual(self.feed(3,.1), [])
        self.assertEqual(self.feed(40,0), [])
        self.assertEqual(self.feed(15,.1), [('start',None)])
        self.assertEqual(self.feed(15,0), [])
        self.assertEqual(self.feed(20,.1), [])
        self.assertEqual([e for e,_ in self.feed(30,0)], ['end'])
        self.assertEqual(self.feed(60,0), [])

    def test_overflow_discards_entire_sentence_and_recovers_after_silence(self):
        self.assertEqual([e for e,_ in self.feed(1500,.1)], ['start','reject'])
        self.assertEqual(self.feed(31,0), [])
        self.assertEqual(self.feed(15,.1), [('start',None)])
        self.assertEqual([e for e,_ in self.feed(31,0)], ['end'])


class Conversation:
    def __init__(self):
        self.events = []
        self.ws = self.messages()
        self.turns = asyncio.Queue(8)

    async def messages(self):
        for key in ['wrong','active','active']:
            yield json.dumps({'type':'agent_result','task_id':key,'text':'answer'})

    async def send(self, kind, **kwargs):
        self.events.append((kind,kwargs))


class ResultTests(unittest.IsolatedAsyncioTestCase):
    async def test_tickets(self):
        from types import SimpleNamespace
        c = Conversation()
        c.playback = SimpleNamespace(epoch=2)
        call = NativeCall(c)
        call.tickets['active'] = True
        await call.receive()
        self.assertEqual([kind for kind,_ in c.events], ['agent_result_rejected','agent_result_queued','agent_result_rejected'])
        self.assertEqual(c.turns.qsize(),1)
        self.assertFalse(call.tickets)

    async def test_vad_and_interjections_do_not_steal_a_pending_reply(self):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        c = Conversation()
        c.playback = SimpleNamespace(epoch=0,sent={},played={})
        c.interrupt = AsyncMock()
        call = NativeCall(c)
        self.assertTrue(await call.admit('a','上海明天的天气怎么样'))
        call.detector.vad = FakeVad()
        async def noise():
            yield np.full(6400, .05, dtype='<f4').tobytes()
        c.ws = noise()
        await call.receive()
        self.assertFalse(await call.admit('b','嗯。'))
        self.assertFalse(await call.admit('c','[ENS]'))
        self.assertTrue(await call.admit('d','你是谁'))
        self.assertEqual(list(call.tickets),['a','d'])
        c.playback.sent['speech'] = 100
        self.assertFalse(await call.admit('e','嗯'))
        c.interrupt.assert_not_awaited()
        self.assertTrue(await call.admit('f','等等，我还有个问题'))
        c.interrupt.assert_awaited_once_with('confirmed_speech')


if __name__ == '__main__':
    unittest.main()
