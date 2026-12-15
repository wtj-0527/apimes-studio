import unittest
from io import BytesIO

from worker import read_request


class FrameTests(unittest.TestCase):
    def test_pcm_newlines_do_not_consume_next_header(self):
        stream = BytesIO(
            b'{"id":7,"bytes":2,"vocabulary":[" pnpm ","pnpm","<|im_end|>"]}\n'
            b'\n\x00{"id":8,"bytes":2}\n\x00\x01'
        )
        self.assertEqual(read_request(stream), (7, b"\n\x00", None, ["pnpm"]))
        self.assertEqual(read_request(stream), (8, b"\x00\x01", None, []))

    def test_reject_incomplete_or_unbounded_samples(self):
        for size in (-1, 1, 4, 960002):
            with self.subTest(size=size), self.assertRaises(ValueError):
                read_request(BytesIO(b'{"id":1,"bytes":%d}\n\0\0' % size))
