"""Classify complete JS/TS source lines. Missing entries require further review."""
import re

NAME = b"or" b"ca"
TOKEN = re.compile(NAME, re.I)
MENTION = re.compile(b"@" + NAME + b"-bots", re.I)
SOURCE = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts")
TEST = re.compile(r"\.(test|spec)\.[cm]?[jt]sx?$")
INTERNAL_KINDS = frozenset({"source-comment", "module-specifier", "test-fixture", "internal-protocol"})

MODULE = rb"""(['"])(?:\.{1,2}/|@""" + NAME + rb"""/)[\w./-]+\1"""
IMPORT = re.compile(
    rb"(?:import|(?:import|export) [\w {},*$]+ from|} from) " + MODULE + rb";?"
)
LOAD = re.compile(
    rb"(?:const (?:\w+|\{[\w ,:]+\}) = )?(?:await )?(?:import|require)\("
    + MODULE + rb"\);?"
)
MOCK = re.compile(
    rb"vi\.(?:mock|doMock|unmock)\(" + MODULE
    + rb"(?:\);?|, (?:async )?\(\) => \(?\{)"
)
DECLARATION = re.compile(rb"""declare module (['"])""" + NAME + rb"""(?:/[\w.-]+)?\1 \{""")
TEMP = re.compile(
    rb"const \w+ = (?:await )?(?:(?:fs\.)?mkdtemp(?:Sync)?\((?:path\.)?join\((?:os\.)?tmpdir\(\), "
    + rb"""(['"])""" + NAME + rb"""[a-z0-9-]*-\1\)\)|tempRoot\((['"])"""
    + NAME + rb"""[a-z0-9-]*-\2\));?"""
)
ADDRESS = re.compile(
    rb"""(?:(?:from|to|rootSession|identity): (['"])""" + NAME + rb"""_session_id:[\w-]+\1"""
    + rb"""|itemId: (['"])""" + NAME + rb""":send:[\w-]+\2),?"""
)
SYMBOL = re.compile(
    rb"""(?:export )?const \w+ = Symbol\.for\((['"])""" + NAME + rb"""(?:\.\w+)+\1\);?"""
)
FIELD = re.compile(rb"(?:readonly )?(?:creator_)?" + NAME + rb"_session_id\??: string[;,]?")
MARK = re.compile(rb"""['"`/<]""")
STRING = re.compile(rb"""'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`$\\])*`""")


def _statement(line, test):
    if IMPORT.fullmatch(line) or LOAD.fullmatch(line) or DECLARATION.fullmatch(line):
        return "module-specifier"
    if FIELD.fullmatch(line) or SYMBOL.fullmatch(line):
        return "internal-protocol"
    if test:
        if MOCK.fullmatch(line):
            return "module-specifier"
        if TEMP.fullmatch(line) or ADDRESS.fullmatch(line):
            return "test-fixture"
    return None


def internal_lines(path, data):
    """Return {one_based_line: kind} for a complete file supplied as bytes."""
    result = {}
    if not path.endswith(SOURCE) or b"\0" in data:
        return result
    test = TEST.search(path) is not None
    block = False
    for number, raw in enumerate(data.splitlines(), 1):
        if b"\xe2\x80\xa8" in raw or b"\xe2\x80\xa9" in raw:
            break
        pos = 0
        code = False
        while pos < len(raw):
            if block:
                end = raw.find(b"*/", pos)
                if end < 0:
                    break
                block = False
                pos = end + 2
                continue
            mark = MARK.search(raw, pos)
            if not mark:
                code |= bool(raw[pos:].strip())
                break
            code |= bool(raw[pos:mark.start()].strip())
            pos = mark.start()
            if raw.startswith(b"//", pos):
                break
            if raw.startswith(b"/*", pos):
                block = True
                pos += 2
                continue
            code = True
            string = STRING.match(raw, pos)
            if string:
                pos = string.end()
            elif raw[pos] == ord("<") and path.endswith((".ts", ".mts", ".cts")):
                pos += 1
            else:
                # A template, regex, JSX or continued string may change all later line contexts.
                return result
        if b"sourceURL=" in raw or b"sourceMappingURL=" in raw or raw.lstrip().startswith(b"///"):
            continue
        hits = list(TOKEN.finditer(raw))
        if not hits or MENTION.search(raw):
            continue
        if any(m.group() not in (NAME, NAME.title(), NAME.upper()) for m in hits):
            continue
        kind = _statement(raw.strip(), test) if code else "source-comment"
        if kind:
            result[number] = kind
    return result
