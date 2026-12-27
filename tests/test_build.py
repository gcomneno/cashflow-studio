"""Offline build qualification. Every destructive probe uses a temporary copy."""

import base64
import contextlib
import hashlib
from html.parser import HTMLParser
import importlib.util
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
INPUTS = ("build.py", "CashFlow.template.html", "core/cashflow.mjs",
          "core/multi-account.mjs", "core/document.mjs", "core/encrypted-document.mjs")
ARTIFACTS = ("CashFlow-local.html", "CashFlow-web.html", "build-security.json")
HISTORICAL = ("CashFlow.html", "CashFlow-0.2.html", "CashFlow-0.3.html")
MARKERS = ("__CASHFLOW_CORE__", "__MULTI_ACCOUNT_CORE__", "__DOCUMENT_CORE__", "__ENCRYPTED_DOCUMENT_CORE__",
           "__EDITION_CONFIG__", "__CSP_META__")


def digest(content):
    return hashlib.sha256(content).hexdigest()


def hash_source(text):
    return "'sha256-" + base64.b64encode(hashlib.sha256(text.encode("utf-8")).digest()).decode("ascii") + "'"


class Tags(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.tags = []
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))


class BuildTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="cashflow-build-test-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for name in INPUTS + HISTORICAL:
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, target)
        self.build()

    def command(self, *args, optimized=False):
        flags = ["-B", "-O"] if optimized else ["-B"]
        return subprocess.run([sys.executable, *flags, str(self.root / "build.py"), *args],
                              cwd=self.root, capture_output=True, text=True, encoding="utf-8")

    def build(self):
        result = self.command()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "BUILD=PASS")

    def check_failure(self, result, diagnostic):
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn("=PASS", result.stdout + result.stderr)
        self.assertIn(diagnostic, result.stderr)

    def content(self, name):
        return (self.root / name).read_bytes()

    def outputs(self):
        return {name: self.content(name) for name in ARTIFACTS}

    def metadata(self):
        return json.loads(self.content("build-security.json"))

    def html(self, entry):
        return self.content(entry["artifact"]).decode("utf-8")

    def inline(self, entry, tag):
        blocks = re.findall(rf"<{tag}>(.*?)</{tag}>", self.html(entry), re.DOTALL)
        self.assertEqual(len(blocks), 1)
        return blocks[0]

    def mutate(self, name, old, new):
        path = self.root / name
        text = path.read_text(encoding="utf-8")
        self.assertIn(old, text)
        path.write_text(text.replace(old, new), encoding="utf-8", newline="\n")

    def load_build(self):
        spec = importlib.util.spec_from_file_location("fixture_build", self.root / "build.py")
        module = importlib.util.module_from_spec(spec)
        # Loading fixture code must not produce pyc files.
        with patch.object(sys, "dont_write_bytecode", True):
            spec.loader.exec_module(module)
        return module

    def snapshot(self):
        return {p.relative_to(self.root).as_posix():
                (p.read_bytes(), p.stat().st_mtime_ns, p.stat().st_ino)
                for p in self.root.rglob("*") if p.is_file()}

    def test_both_editions_and_metadata_generated(self):
        for name in ARTIFACTS:
            (self.root / name).unlink()
        self.build()
        self.assertEqual({p.name for p in self.root.glob("CashFlow-*.html")},
                         {"CashFlow-local.html", "CashFlow-web.html", "CashFlow-0.2.html", "CashFlow-0.3.html"})
        self.assertEqual([entry["edition"] for entry in self.metadata()["editions"]], ["local", "web"])
        self.assertTrue(all(self.content(name) for name in ARTIFACTS))

    def test_artifact_bytes_deterministic(self):
        first = self.outputs()
        self.build()
        for name in ARTIFACTS[:2]:
            self.assertEqual(self.content(name), first[name])

    def test_metadata_bytes_deterministic(self):
        first = self.content("build-security.json")
        self.build()
        self.assertEqual(self.content("build-security.json"), first)

    def test_local_capabilities(self):
        self.check_capabilities("local", True)

    def test_web_capabilities(self):
        self.check_capabilities("web", False)

    def check_capabilities(self, edition, enabled):
        entry = next(item for item in self.metadata()["editions"] if item["edition"] == edition)
        config = {"edition": edition, "plaintextStorage": enabled, "plaintextExport": enabled}
        self.assertEqual(entry["capabilities"], config)
        literal = re.search(r"const config = (.*);", self.inline(entry, "script")).group(1)
        self.assertEqual(json.loads(literal), config)
        self.assertEqual(entry["artifact"], f"CashFlow-{edition}.html")

    def test_exactly_one_script_and_stylesheet(self):
        for entry in self.metadata()["editions"]:
            tags = Tags(self.html(entry)).tags
            for name in ("script", "style"):
                self.assertEqual([attrs for tag, attrs in tags if tag == name], [{}])
                block = self.inline(entry, name)
                self.assertTrue(block.startswith("\n") and block.endswith("\n"))

    def test_script_hashes_independently_recomputed(self):
        sources = []
        for entry in self.metadata()["editions"]:
            block = self.inline(entry, "script")
            self.assertEqual(entry["script_csp_source"], hash_source(block))
            self.assertNotEqual(entry["script_csp_source"], hash_source(block.strip()))
            sources.append(entry["script_csp_source"])
        self.assertNotEqual(*sources)

    def test_stylesheet_hashes_independently_recomputed(self):
        sources = []
        for entry in self.metadata()["editions"]:
            block = self.inline(entry, "style")
            self.assertEqual(entry["stylesheet_csp_source"], hash_source(block))
            self.assertNotEqual(entry["stylesheet_csp_source"], hash_source(block.strip()))
            sources.append(entry["stylesheet_csp_source"])
        self.assertEqual(*sources)

    def test_complete_artifact_digests(self):
        for entry in self.metadata()["editions"]:
            self.assertEqual(entry["sha256"], digest(self.content(entry["artifact"])))

    def test_exact_artifact_byte_lengths(self):
        for entry in self.metadata()["editions"]:
            content = self.content(entry["artifact"])
            self.assertEqual(entry["byte_length"], len(content))
            self.assertGreater(len(content), len(content.decode("utf-8")))

    def test_csp_meta_placement_and_content(self):
        for entry in self.metadata()["editions"]:
            tags = Tags(self.html(entry)).tags
            metas = [(i, attrs) for i, (tag, attrs) in enumerate(tags)
                     if tag == "meta" and attrs.get("http-equiv", "").lower() == "content-security-policy"]
            self.assertEqual(len(metas), 1)
            index, attrs = metas[0]
            self.assertEqual(attrs["content"], entry["meta_csp"])
            self.assertEqual(tags[:index], [("html", {"lang": "it"}), ("head", {}), ("meta", {"charset": "utf-8"})])
            self.assertTrue(all(index < i for i, (tag, _) in enumerate(tags) if tag in ("script", "style")))

    def test_restrictive_complete_csp(self):
        for entry in self.metadata()["editions"]:
            directives = [part.split() for part in entry["meta_csp"].split(";") if part.strip()]
            self.assertEqual(len(directives), 11)
            actual = {part[0]: part[1:] for part in directives}
            expected = {key: ["'none'"] for key in (
                "default-src", "script-src-attr", "style-src-attr", "connect-src", "base-uri",
                "form-action", "object-src", "worker-src", "frame-src")}
            expected.update({"script-src": [entry["script_csp_source"]],
                             "style-src": [entry["stylesheet_csp_source"]]})
            self.assertEqual(actual, expected)
            for field in ("meta_csp", "http_header_csp"):
                self.assertNotRegex(entry[field], r"unsafe-inline|unsafe-eval|\*|nonce-|https?:|data:|blob:|report-uri|report-to")

    def test_frame_ancestors_only_in_http_header(self):
        for entry in self.metadata()["editions"]:
            self.assertNotIn("frame-ancestors", entry["meta_csp"])
            self.assertEqual(entry["http_header_csp"], entry["meta_csp"] + " frame-ancestors 'none';")

    def test_metadata_schema(self):
        metadata = self.metadata()
        self.assertEqual(set(metadata), {"schema_version", "editions"})
        self.assertEqual(metadata["schema_version"], 1)
        for entry in metadata["editions"]:
            self.assertEqual(set(entry), {"edition", "artifact", "byte_length", "sha256", "capabilities",
                                        "script_csp_source", "stylesheet_csp_source", "meta_csp", "http_header_csp"})
        self.assertNotIn(str(self.root), self.content("build-security.json").decode("utf-8"))

    def test_missing_template_markers_rejected(self):
        original = self.content("CashFlow.template.html")
        for marker in MARKERS:
            with self.subTest(marker=marker):
                (self.root / "CashFlow.template.html").write_bytes(original.replace(marker.encode(), b""))
                self.check_failure(self.command(), marker)

    def test_duplicate_template_markers_rejected(self):
        original = self.content("CashFlow.template.html")
        for marker in MARKERS:
            with self.subTest(marker=marker):
                (self.root / "CashFlow.template.html").write_bytes(original.replace(marker.encode(), (marker * 2).encode()))
                self.check_failure(self.command(), marker)

    def test_unresolved_markers_rejected(self):
        for name in ("CashFlow.template.html", "core/document.mjs"):
            with self.subTest(name=name):
                original = self.content(name)
                (self.root / name).write_bytes(original + b"\n__UNEXPECTED_BUILD_MARKER__\n")
                self.check_failure(self.command(), "unresolved build marker")
                (self.root / name).write_bytes(original)

    def test_unsupported_module_syntax_rejected(self):
        path = self.root / "core/cashflow.mjs"
        original = path.read_bytes()
        for syntax in ('export default forecast;', 'export { forecast };', 'export * from "./x.mjs";',
                       'export class X {}', 'export async function extra() {}',
                       'import other from "./x.mjs";', 'import\n{ x } from "./x.mjs";',
                       'import("./x.mjs");', 'console.log(import.meta);',
                       'im\\u0070ort("./x.mjs");'):
            with self.subTest(syntax=syntax):
                path.write_bytes(original + ("\n" + syntax + "\n").encode("utf-8"))
                self.check_failure(self.command(), "core/cashflow.mjs: unsupported module")

    def test_expected_module_declarations_required_once(self):
        for name, literal in (("core/multi-account.mjs", 'import { forecast } from "./cashflow.mjs";'),
                              ("core/document.mjs", "export function serializeDocument(")):
            original = self.content(name)
            for replacement in ("", literal * 2):
                with self.subTest(name=name, replacement=replacement):
                    (self.root / name).write_bytes(original.replace(literal.encode(), replacement.encode()))
                    self.check_failure(self.command(), name)
            (self.root / name).write_bytes(original)

    def test_encrypted_module_exact_assembly_after_document(self):
        build = self.load_build()
        marker, name, dependency, declarations = build.MODULES[-1]
        self.assertEqual(marker, "__ENCRYPTED_DOCUMENT_CORE__")
        self.assertEqual(build.MODULES[-2][1], "core/document.mjs")
        expected = self.content(name).decode("utf-8").replace(dependency, "", 1)
        for declaration in declarations:
            expected = expected.replace("export " + declaration, declaration, 1)
        assembled = build.assemble_module(self.root, name, dependency, declarations)
        self.assertEqual(assembled, expected)
        self.assertIn('"\\ufeff"', assembled)
        for artifact in ARTIFACTS[:2]:
            script, _, _ = build.inspect_html(self.content(artifact).decode("utf-8"), artifact)
            self.assertIn(assembled, script)
            self.assertLess(script.index("function serializeDocument("), script.index("const ENCRYPTED_DOCUMENT_LIMITS ="))

    def test_encrypted_import_and_all_exports_required_exactly_once(self):
        build = self.load_build()
        _, name, dependency, declarations = build.MODULES[-1]
        path = self.root / name
        original = path.read_bytes()
        for literal in (dependency,) + tuple("export " + declaration for declaration in declarations):
            for replacement in ("", literal * 2):
                with self.subTest(literal=literal, replacement=replacement):
                    path.write_bytes(original.replace(literal.encode(), replacement.encode()))
                    self.check_failure(self.command(), name)
        path.write_bytes(original)

    def test_encrypted_module_rejects_unlisted_async_exports(self):
        path = self.root / "core/encrypted-document.mjs"
        original = path.read_bytes()
        for syntax in ('export async function extra() {}', 'export function extra() {}',
                       'export async function* extra() {}', 'export { encryptDocument };',
                       'export default decryptDocument;', 'export const extra = 1;'):
            with self.subTest(syntax=syntax):
                path.write_bytes(original + ("\n" + syntax).encode())
                self.check_failure(self.command(), "unsupported module")

    def test_encrypted_module_rejects_alternate_or_additional_imports(self):
        path = self.root / "core/encrypted-document.mjs"
        original = path.read_bytes()
        dependency = b'import { normalizeDocument, serializeDocument } from "./document.mjs";'
        for changed in (original.replace(dependency, dependency.replace(b"{ ", b"{")),
                        original.replace(dependency, b'import { serializeDocument, normalizeDocument } from "./document.mjs";'),
                        original + b'\nimport "./other.mjs";',
                        original + b'\nimport("./other.mjs");'):
            with self.subTest(changed=changed[-60:]):
                path.write_bytes(changed)
                self.check_failure(self.command(), "core/encrypted-document.mjs")

    def test_native_bom_probe_exception_does_not_allow_other_unicode_escapes(self):
        path = self.root / "core/encrypted-document.mjs"
        original = path.read_bytes()
        for syntax in ('const extra = "\\u0069mport";', 'im\\u0070ort("./other.mjs");',
                       'const extra = "\\ufeff";', '// \\u0065xport'):
            with self.subTest(syntax=syntax):
                path.write_bytes(original + ("\n" + syntax).encode())
                self.check_failure(self.command(), "unsupported module")

    def test_native_bom_probe_required_once(self):
        path = self.root / "core/encrypted-document.mjs"
        original = path.read_bytes()
        probe = next(line for line in original.splitlines() if b'"\\ufeff"' in line)
        for replacement in (b"", probe + b"\n" + probe):
            with self.subTest(replacement=replacement):
                path.write_bytes(original.replace(probe, replacement))
                self.check_failure(self.command(), "native BOM probe")

    def test_encrypted_module_failure_preserves_outputs_with_optimized_python(self):
        path = self.root / "core/encrypted-document.mjs"
        path.write_bytes(path.read_bytes() + b"\nexport async function unlisted() {}")
        before = self.outputs()
        self.check_failure(self.command(optimized=True), "unsupported module")
        self.assertEqual(self.outputs(), before)

    def test_invalid_edition_configurations_rejected(self):
        build = self.load_build()
        local, web = build.EDITIONS
        invalid = ((), (web, local), [local, web], (local,),
                   (local, {**web, "edition": "unknown"}),
                   ({**local, "plaintextExport": False}, web),
                   (local, {**web, "plaintextStorage": True}),
                   ({**local, "plaintextStorage": 1}, web),
                   (local, {"edition": "web"}), (local, {**web, "extra": True}))
        for configs in invalid:
            with self.subTest(configs=configs), self.assertRaisesRegex(build.BuildError, "unsupported edition"):
                build.generate_outputs(self.root, configs)
        self.mutate("build.py", '"plaintextStorage": True', '"plaintextStorage": False')
        self.check_failure(self.command(), "unsupported edition configuration: local")

    def test_missing_artifact_check_fails(self):
        for name in ARTIFACTS:
            with self.subTest(name=name):
                original = self.content(name)
                (self.root / name).unlink()
                self.check_failure(self.command("--check"), name)
                (self.root / name).write_bytes(original)

    def test_stale_artifact_check_fails(self):
        for name in ARTIFACTS[:2]:
            with self.subTest(name=name):
                original = self.content(name)
                (self.root / name).write_bytes(original + b"\n")
                self.check_failure(self.command("--check"), name)
                (self.root / name).write_bytes(original)

    def test_tampered_and_malformed_metadata_check_fails(self):
        original = self.content("build-security.json")
        changed = self.metadata()
        changed["editions"][0]["sha256"] = "0" * 64
        for tampered in (json.dumps(changed).encode(), b"not JSON", original + b"\n"):
            with self.subTest(tampered=tampered[:40]):
                (self.root / "build-security.json").write_bytes(tampered)
                self.check_failure(self.command("--check"), "build-security.json")

    def test_optimized_python_check_failure(self):
        for name in ARTIFACTS:
            original = self.content(name)
            for tampered in (None, b"tampered"):
                with self.subTest(name=name, tampered=tampered):
                    if tampered is None:
                        (self.root / name).unlink()
                    else:
                        (self.root / name).write_bytes(tampered)
                    self.check_failure(self.command("--check", optimized=True), name)
                    (self.root / name).write_bytes(original)
        self.mutate("CashFlow.template.html", "__CSP_META__", "")
        self.check_failure(self.command("--check", optimized=True), "__CSP_META__")

    def test_check_mode_never_rewrites(self):
        for optimized in (False, True):
            before = self.snapshot()
            result = self.command("--check", optimized=optimized)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.strip(), "REPRODUCIBLE_BUILD=PASS")
            self.assertEqual(self.snapshot(), before)
            for name in ARTIFACTS:
                original = self.content(name)
                (self.root / name).write_bytes(original + b"tampered")
                before = self.snapshot()
                self.check_failure(self.command("--check", optimized=optimized), name)
                self.assertEqual(self.snapshot(), before)
                (self.root / name).write_bytes(original)

    def test_unknown_arguments_rejected_without_writes(self):
        for args in (("--unknown",), ("--chec",), ("--check", "extra"), ("--check=true",)):
            with self.subTest(args=args):
                before = self.snapshot()
                self.check_failure(self.command(*args), "unrecognized arguments" if args != ("--check=true",) else "ignored explicit argument")
                self.assertEqual(self.snapshot(), before)

    def test_historical_artifacts_preserved(self):
        before = {name: self.content(name) for name in HISTORICAL}
        # Sentinel confirms the builder never regenerates a historical name.
        (self.root / "CashFlow-0.3.html").write_bytes(b"historical fixture sentinel\n")
        before["CashFlow-0.3.html"] = self.content("CashFlow-0.3.html")
        self.build()
        self.assertEqual({name: self.content(name) for name in HISTORICAL}, before)
        self.assertEqual(self.command("--check").returncode, 0)

    def test_build_failure_preserves_existing_outputs(self):
        original = self.content("CashFlow.template.html")
        before = self.outputs()
        faults = ((b"__DOCUMENT_CORE__", b""), (b"__CSP_META__", b"__CSP_META____CSP_META__"),
                  (b"</style>", b"</style><style></style>"),
                  (b"<head>", b"<head><script></script>"),
                  (b"</body>", b"__UNKNOWN__</body>"))
        for old, new in faults:
            with self.subTest(fault=new):
                (self.root / "CashFlow.template.html").write_bytes(original.replace(old, new))
                result = self.command()
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn("=PASS", result.stdout + result.stderr)
                self.assertEqual(self.outputs(), before)

    def test_second_edition_validation_failure_precedes_replacement(self):
        build = self.load_build()
        inspect = build.inspect_html
        before = self.outputs()
        seen = []

        def fail_web(html, filename):
            seen.append(filename)
            if filename == "CashFlow-web.html":
                raise build.BuildError("CashFlow-web.html: injected validation failure")
            return inspect(html, filename)

        with patch.object(build, "inspect_html", side_effect=fail_web), contextlib.redirect_stderr(io.StringIO()) as errors:
            self.assertEqual(build.main([]), 1)
        self.assertIn("CashFlow-local.html", seen)
        self.assertIn("CashFlow-web.html", errors.getvalue())
        self.assertEqual(self.outputs(), before)

    def test_staging_failure_preserves_outputs_and_cleans_up(self):
        build = self.load_build()
        before = self.snapshot()
        with patch.object(build.os, "fsync", side_effect=[None, OSError("injected staging failure")]), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(build.main([]), 1)
        self.assertEqual(self.snapshot(), before)

    def test_lf_utf8_normalization(self):
        before = self.outputs()
        for name in INPUTS[1:]:
            (self.root / name).write_bytes(self.content(name).replace(b"\n", b"\r\n"))
        self.build()
        self.assertEqual(self.outputs(), before)
        for content in before.values():
            self.assertNotIn(b"\r", content)
            self.assertFalse(content.startswith(b"\xef\xbb\xbf"))
            content.decode("utf-8")

    def test_browser_relevant_boundary_hazards_rejected(self):
        original = self.content("CashFlow.template.html")
        before = self.outputs()
        for old, new in ((b"<script>", b"<script>\xff"),
                         (b"<script>", b"<script>\x00"),
                         (b"<script>", b"<script><!--<script>"),
                         (b"<style>", b"<style>\x00"),
                         (b"<style>", b"<style>body{background:url(https://example.invalid)}"),
                         (b'<body>', b'<body onload="alert(1)">'),
                         (b'<body>', b'<body style="color:red">')):
            with self.subTest(new=new):
                (self.root / "CashFlow.template.html").write_bytes(original.replace(old, new))
                result = self.command()
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn("=PASS", result.stdout + result.stderr)
                self.assertEqual(self.outputs(), before)


if __name__ == "__main__":
    unittest.main()
