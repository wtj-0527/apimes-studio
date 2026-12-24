import io
import struct
import unittest
import zipfile

from check_android_dex import check


def dex(name, direct):
    # Minimal tables with an <init> method_id even when class_data omits it.
    data = bytearray(320)
    data[:8] = b"dex\n035\0"
    struct.pack_into("<12I", data, 56, 3, 112, 2, 124, 1, 132, 0, 0, 1, 144, 1, 152)
    struct.pack_into("<3I", data, 112, 184, 216, 230)
    struct.pack_into("<2I", data, 124, 0, 1)
    struct.pack_into("<3I", data, 132, 1, 1, 0)
    struct.pack_into("<HHI", data, 144, 0, 0, 2)
    struct.pack_into("<8I", data, 152, 0, 1, 0, 0, 0, 0, 244, 0)
    for offset, text in [(184, f"L{name};"), (216, "V"), (230, "<init>")]:
        data[offset] = len(text)
        data[offset + 1:offset + 1 + len(text)] = text.encode()
    data[244:252] = bytes([0, 0, direct, 0, 0, 1, 128, 2])
    return data


class DexTest(unittest.TestCase):
    def test_requires_definition_across_dex_files(self):
        for direct in (0, 1):
            apk = io.BytesIO()
            with zipfile.ZipFile(apk, "w") as archive:
                archive.writestr("classes.dex", dex("Job", 1))
                archive.writestr("classes2.dex", dex("Database", direct))
            required = {"Job": "()V", "Database": "()V"}
            if direct:
                check(apk, required)
            else:
                with self.assertRaisesRegex(ValueError, "Database"):
                    check(apk, required)


if __name__ == "__main__":
    unittest.main()
