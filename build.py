"""Deterministic, offline assembly of the two supported CashFlow editions."""

import argparse
import base64
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
EDITIONS = (
    {"edition": "local", "plaintextStorage": True, "plaintextExport": True},
    {"edition": "web", "plaintextStorage": False, "plaintextExport": False},
)
MODULES = (
    ("__CASHFLOW_CORE__", "core/cashflow.mjs", None,
     ("function validate(", "function forecast(", "function exportJSON(", "function importJSON(")),
    ("__MULTI_ACCOUNT_CORE__", "core/multi-account.mjs",
     'import { forecast } from "./cashflow.mjs";', ("function forecastAccounts(",)),
    ("__DOCUMENT_CORE__", "core/document.mjs",
     'import { forecastAccounts } from "./multi-account.mjs";',
     ("const IMPORT_FILE_LIMIT_BYTES =", "const IMPORT_TEXT_LIMIT_CODE_UNITS =",
      "function normalizeDocument(", "function parseDocument(", "function serializeDocument(")),
    ("__ENCRYPTED_DOCUMENT_CORE__", "core/encrypted-document.mjs",
     'import { normalizeDocument, serializeDocument } from "./document.mjs";',
     ("const ENCRYPTED_DOCUMENT_LIMITS =", "function parseEncryptedEnvelope(",
      "function encryptedDocumentsAvailable(", "async function encryptDocument(",
      "async function decryptDocument(")),
)
MARKERS = tuple(module[0] for module in MODULES) + ("__EDITION_CONFIG__", "__CSP_META__")
BUILD_MARKER = re.compile(r"__[A-Za-z0-9_]+__")


class BuildError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise BuildError(message)


def read_source(root, filename):
    # Universal newline normalization happens before substitutions and hashing.
    try:
        source = (root / filename).read_text(encoding="utf-8")
    except UnicodeError as error:
        raise BuildError(f"{filename}: invalid UTF-8 source") from error
    require("\x00" not in source, f"{filename}: NUL is unsupported")
    return source


def assemble_module(root, filename, dependency, declarations):
    source = read_source(root, filename)
    if dependency is not None:
        require(source.splitlines().count(dependency) == 1,
                f"{filename}: expected exactly one import {dependency}")
        source = source.replace(dependency, "", 1)
    for declaration in declarations:
        literal = "export " + declaration
        require(len(re.findall(r"^" + re.escape(literal), source, re.MULTILINE)) == 1,
                f"{filename}: expected exactly one declaration {literal}")
        source = re.sub(r"^" + re.escape(literal), lambda _: declaration,
                        source, count=1, flags=re.MULTILINE)
    # Deliberately conservative literal contract, not a JavaScript parser.
    # Also rejects these standalone words in strings/comments and unlisted
    # Unicode escapes, rather than interpreting alternate module syntax.
    syntax_source = source
    if filename == "core/encrypted-document.mjs":
        # The accepted capability probe compares a preserved BOM. Permit only
        # this exact literal line for inspection; emitted module bytes stay intact.
        bom_probe = '            decoder.decode(new Uint8Array([0xef, 0xbb, 0xbf])) !== "\\ufeff") throw new Error();'
        require(source.splitlines().count(bom_probe) == 1,
                f"{filename}: expected exactly one native BOM probe")
        syntax_source = syntax_source.replace(bom_probe, "", 1)
    require(not re.search(r"\b(?:import|export)\b|\\u", syntax_source),
            f"{filename}: unsupported module import/export syntax or Unicode escape")
    return source


class InlineHTML(HTMLParser):
    """Inspect raw script/style text; never strip its boundary newlines."""

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.blocks = {"script": [], "style": []}
        self.active = None
        self.policy = None
        self.in_head = False

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        require(len(values) == len(attrs), f"duplicate HTML attributes on {tag}")
        if tag == "head":
            self.in_head = True
        if tag == "meta" and values.get("http-equiv", "").lower() == "content-security-policy":
            require(self.in_head and self.policy is None, "CSP meta must occur once inside head")
            require(set(values) == {"http-equiv", "content"}, "invalid CSP meta attributes")
            self.policy = values["content"]
        elif self.policy is None:
            require(tag in ("html", "head") or
                    (tag == "meta" and values == {"charset": "utf-8"}),
                    f"CSP meta must precede {tag}")
        require(not any(key == "style" or key.startswith("on") for key in values),
                f"inline style/event attribute unsupported on {tag}")
        require(not any(key in values for key in ("src", "href", "srcset", "action", "formaction")),
                f"resource/navigation attribute unsupported on {tag}")
        require(tag not in ("base", "link", "iframe", "object", "embed", "img", "audio", "video", "source", "track"),
                f"resource element unsupported: {tag}")
        if tag in self.blocks:
            require(not attrs and self.active is None, f"expected bare inline {tag}")
            self.blocks[tag].append("")
            self.active = tag

    def handle_startendtag(self, tag, attrs):
        raise BuildError(f"self-closing element unsupported: {tag}")

    def handle_endtag(self, tag):
        if tag == "head":
            self.in_head = False
        if tag in self.blocks:
            require(self.active == tag, f"unexpected closing {tag}")
            self.active = None

    def handle_data(self, data):
        if self.active:
            self.blocks[self.active][-1] += data


def inspect_html(html, filename):
    require(not BUILD_MARKER.search(html), f"{filename}: unresolved build marker")
    require("\r" not in html and "\x00" not in html, f"{filename}: invalid text normalization")
    parser = InlineHTML()
    try:
        parser.feed(html)
        parser.close()
        require(parser.policy is not None, "missing CSP meta")
        require(parser.active is None, "unclosed inline block")
        for tag in ("script", "style"):
            require(len(parser.blocks[tag]) == 1, f"expected exactly one {tag}")
            # Keep HTMLParser within the canonical raw-text subset, including
            # protection against HTML script escape/double-escape states.
            matches = re.findall(rf"<{tag}>(.*?)</{tag}>", html, re.DOTALL)
            require(len(matches) == 1 and matches[0] == parser.blocks[tag][0],
                    f"unexpected {tag} text boundaries")
            require(not re.search(r"<!--|<\s*/?\s*(?:script|style)\b", matches[0], re.IGNORECASE),
                    f"unsupported HTML escape/tag inside {tag}")
        style = parser.blocks["style"][0]
        require(not re.search(r"url\s*\(|@import\b", style, re.IGNORECASE),
                "stylesheet resource reference unsupported")
    except BuildError as error:
        raise BuildError(f"{filename}: {error}") from error
    return parser.blocks["script"][0], parser.blocks["style"][0], parser.policy


def csp_source(text):
    digest = hashlib.sha256(text.encode("utf-8")).digest()
    return "'sha256-" + base64.b64encode(digest).decode("ascii") + "'"


def meta_policy(script, style):
    return (f"default-src 'none'; script-src {script}; script-src-attr 'none'; "
            f"style-src {style}; style-src-attr 'none'; connect-src 'none'; "
            "base-uri 'none'; form-action 'none'; object-src 'none'; "
            "worker-src 'none'; frame-src 'none';")


def generate_outputs(root, editions=EDITIONS):
    # Exact types matter: Python considers True == 1.
    require(type(editions) is tuple and len(editions) == 2,
            "unsupported edition configurations: expected ordered local/web pair")
    for config, edition in zip(editions, ("local", "web")):
        require(type(config) is dict and set(config) == {"edition", "plaintextStorage", "plaintextExport"}
                and type(config["edition"]) is str and config["edition"] == edition
                and type(config["plaintextStorage"]) is bool
                and type(config["plaintextExport"]) is bool
                and config["plaintextStorage"] is (edition == "local")
                and config["plaintextExport"] is (edition == "local"),
                f"unsupported edition configuration: {edition}")
    template = read_source(root, "CashFlow.template.html")
    for marker in MARKERS:
        require(template.count(marker) == 1,
                f"CashFlow.template.html: expected exactly one marker {marker}")
    for marker, filename, dependency, declarations in MODULES:
        template = template.replace(marker, assemble_module(root, filename, dependency, declarations))
    outputs = {}
    entries = []
    for config in editions:
        edition = config["edition"]
        filename = f"CashFlow-{edition}.html"
        canonical_config = {key: config[key] for key in ("edition", "plaintextStorage", "plaintextExport")}
        html = template.replace("__EDITION_CONFIG__", json.dumps(canonical_config, separators=(",", ":")))
        # Provisional meta occupies the final location but is outside both blocks.
        provisional = '<meta http-equiv="Content-Security-Policy" content="pending">'
        script, style, _ = inspect_html(html.replace("__CSP_META__", provisional), filename)
        script_hash, style_hash = csp_source(script), csp_source(style)
        policy = meta_policy(script_hash, style_hash)
        html = html.replace("__CSP_META__", f'<meta http-equiv="Content-Security-Policy" content="{policy}">')
        final_script, final_style, final_policy = inspect_html(html, filename)
        require((script, style, policy) == (final_script, final_style, final_policy),
                f"{filename}: CSP substitution changed inline contents or policy")
        artifact = html.encode("utf-8")
        outputs[filename] = artifact
        entries.append({
            "edition": edition,
            "artifact": filename,
            "byte_length": len(artifact),
            "sha256": hashlib.sha256(artifact).hexdigest(),
            "capabilities": canonical_config,
            "script_csp_source": script_hash,
            "stylesheet_csp_source": style_hash,
            "meta_csp": policy,
            "http_header_csp": policy + " frame-ancestors 'none';",
        })
    manifest = {"schema_version": 1, "editions": entries}
    outputs["build-security.json"] = (json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode("utf-8")
    require(json.loads(outputs["build-security.json"]) == manifest, "build-security.json: serialization mismatch")
    return outputs


def replace_outputs(root, outputs):
    # All assembly/validation and staging finish before the first replacement.
    # Each os.replace is atomic; the group of three replacements is not.
    staged = []
    try:
        for filename, content in outputs.items():
            with tempfile.NamedTemporaryFile(dir=root, prefix=f".{filename}.", suffix=".tmp", delete=False) as file:
                path = Path(file.name)
                staged.append((path, root / filename))
                file.write(content)
                file.flush()
                os.fsync(file.fileno())
            path.chmod(0o644)
        for path, target in staged:
            os.replace(path, target)
    finally:
        for path, _ in staged:
            path.unlink(missing_ok=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--check", action="store_true", help="verify all three outputs without writing")
    args = parser.parse_args(argv)
    try:
        outputs = generate_outputs(ROOT)
        if args.check:
            for filename, expected in outputs.items():
                target = ROOT / filename
                require(target.is_file(), f"{filename}: missing generated artifact")
                require(target.read_bytes() == expected, f"{filename}: generated artifact mismatch")
        else:
            replace_outputs(ROOT, outputs)
    except (BuildError, OSError, UnicodeError) as error:
        print(f"BUILD=FAIL: {error}", file=sys.stderr)
        return 1
    print("REPRODUCIBLE_BUILD=PASS" if args.check else "BUILD=PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
