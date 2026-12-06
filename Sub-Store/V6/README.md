# Sub-Store V6 Native

Native Sub-Store Files, one remote Native Runner, one standalone HTML editor, and four configuration templates. Runtime data stays in the private Sub-Store instance; this repository contains only generic code and synthetic fixtures.

See [`USER_GUIDE.md`](USER_GUIDE.md) for installation, private backup boundaries, the optional native daily trigger, and client output links.

To rebuild the editor and embedded Runner from this directory:

```sh
python3 build_editor.py
node server/build_native.mjs
node tests/test_native.mjs
```

Builds use only Python 3 and Node.js; no server-side build service is required.
