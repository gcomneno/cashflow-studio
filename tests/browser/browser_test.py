"""CashFlow native Firefox end-to-end tests. Standard library only."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
PASSWORD = "Synthetic browser password 123!"
FIXTURE = {
    "version": 2,
    "accounts": [
        {
            "name": name,
            "data": {
                "version": 1,
                "start": "2026-12-01",
                "end": "2026-12-03",
                "initial": initial,
                "daily": 0,
                "events": [
                    {
                        "date": "2026-12-02",
                        "label": label,
                        "amount": amount,
                    }
                ],
            },
        }
        for name, initial, label, amount in [
            ("Synthetic A", 12345, "Entrata sintetica", 500),
            ("Synthetic B", 67890, "Spesa sintetica è", -123),
        ]
    ],
}


def wait_for(predicate, description, timeout=30):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = predicate()
        if result:
            return result
        time.sleep(0.1)
    raise AssertionError(f"Timeout: {description}")


class Browser:
    def __init__(self, directory):
        self.directory = directory
        self.driver = None
        self.session = None

    def request(self, method, path, data=None):
        body = None if data is None else json.dumps(data).encode()
        request = Request(
            self.base + path,
            data=body,
            method=method,
            headers={"Content-Type": "application/json"},
        )
        try:
            with urlopen(request, timeout=45) as response:
                return json.load(response)["value"]
        except HTTPError as error:
            if error.code != 404:
                print(f"WEBDRIVER_HTTP_STATUS={error.code}")
                print(f"WEBDRIVER_COMMAND={method} {path}")
                print(error.read().decode("utf-8", errors="replace"))
            raise

    def command(self, method, path, data=None):
        return self.request(method, self.session + path, data)

    def start(self):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]

        self.base = f"http://127.0.0.1:{port}"
        self.driver = subprocess.Popen(
            ["geckodriver", "--host", "127.0.0.1",
             "--port", str(port)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        def ready():
            try:
                return self.request("GET", "/status")["ready"]
            except OSError:
                return False

        wait_for(ready, "GeckoDriver")

        result = self.request("POST", "/session", {
            "capabilities": {
                "alwaysMatch": {
                    "browserName": "firefox",
                    "unhandledPromptBehavior": "ignore",
                    "moz:firefoxOptions": {
                        "args": ["-headless"],
                        "prefs": {
                            "browser.download.folderList": 2,
                            "browser.download.dir": str(self.directory),
                            "browser.download.useDownloadDir": True,
                            "browser.download.alwaysOpenPanel": False,
                            "browser.helperApps.neverAsk.saveToDisk":
                                "application/vnd.cashflow.encrypted+json,"
                                "application/octet-stream,application/json",
                            "network.proxy.type": 1,
                            "network.proxy.http": "127.0.0.1",
                            "network.proxy.http_port": 9,
                            "network.proxy.ssl": "127.0.0.1",
                            "network.proxy.ssl_port": 9,
                        },
                    },
                },
            },
        })

        self.session = "/session/" + result["sessionId"]
        print("FIREFOX=" + result["capabilities"]["browserVersion"])

    def close(self):
        try:
            if self.session:
                self.command("DELETE", "")
        finally:
            if self.driver:
                self.driver.terminate()
                try:
                    self.driver.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    self.driver.kill()
                    self.driver.wait(timeout=5)

    def navigate(self, artifact):
        self.command("POST", "/url", {"url": artifact.as_uri()})

    def js(self, script, *args):
        return self.command("POST", "/execute/sync", {
            "script": script,
            "args": list(args),
        })

    def element(self, element_id):
        result = self.command("POST", "/element", {
            "using": "css selector",
            "value": "#" + element_id,
        })
        return result["element-6066-11e4-a52e-4f735466cecf"]

    def click(self, element_id):
        self.command(
            "POST", f"/element/{self.element(element_id)}/click", {}
        )

    def type(self, element_id, text):
        self.command(
            "POST", f"/element/{self.element(element_id)}/value",
            {"text": text},
        )

    def alert(self, accept=True):
        def pending():
            try:
                return self.command("GET", "/alert/text")
            except HTTPError as error:
                if error.code == 404:
                    return False
                raise

        message = wait_for(pending, "confirmation dialog")
        action = "accept" if accept else "dismiss"
        self.command("POST", "/alert/" + action, {})
        return message

    def idle(self):
        wait_for(
            lambda: self.js("""
                return !document.getElementById("saveEncrypted").disabled
                    && document.getElementById("cancelOperation").hidden
                    && !document.getElementById("passwordDialog").open
                    && !document.body.inert;
            """),
            "document operation completion",
        )
        assert self.js("""
            return !document.getElementById("passwordDialog").open
                && document.getElementById("documentPassword").value === ""
                && document.getElementById("documentPasswordConfirmation").value === "";
        """), "Password dialog not cleared"

    def workspace(self):
        return self.js("return readWorkspace()")

    def password(self, password, exporting=False):
        wait_for(
            lambda: self.js(
                'return document.getElementById("passwordDialog").open'
            ),
            "password dialog",
        )
        self.type("documentPassword", password)
        if exporting:
            self.type("documentPasswordConfirmation", password)
        self.click("passwordSubmit")

    def open_encrypted(self, path):
        self.type("encryptedFile", str(path))


def run_local(browser, artifact, directory):
    fixture = directory / "fixture.json"
    fixture.write_text(json.dumps(FIXTURE), encoding="utf-8")

    browser.navigate(artifact)
    assert browser.js("return isSecureContext && !!crypto.subtle")

    browser.type("file", str(fixture))
    assert "sostituire" in browser.alert().lower()
    browser.idle()

    expected = browser.workspace()
    assert expected["version"] == 2
    assert len(expected["accounts"]) == 2

    for actual, source in zip(expected["accounts"], FIXTURE["accounts"]):
        assert actual["name"] == source["name"]
        for key in ("start", "end", "initial", "daily"):
            assert actual["data"][key] == source["data"][key]
        assert len(actual["data"]["events"]) == 1
        for key in ("date", "label", "amount"):
            assert actual["data"]["events"][0][key] == (
                source["data"]["events"][0][key]
            )

    print("JSON_IMPORT_GATE=PASS")

    browser.click("saveEncrypted")
    browser.password(PASSWORD, exporting=True)
    browser.idle()

    encrypted = directory / "document.cashflow.enc"

    def downloaded():
        return (
            encrypted.is_file()
            and encrypted.stat().st_size > 0
            and not list(directory.glob("*.part"))
        )

    wait_for(downloaded, "native encrypted download")

    raw = encrypted.read_text(encoding="utf-8")
    envelope = json.loads(raw)

    assert envelope["format"] == "cashflow-encrypted"
    assert envelope["suite"] == "PBKDF2-SHA256-A256GCM"
    assert envelope["iterations"] == 600000
    assert envelope["ciphertext"]
    assert PASSWORD not in raw
    assert "Entrata sintetica" not in raw
    assert browser.workspace() == expected

    print("ENCRYPTED_DOWNLOAD_GATE=PASS")

    browser.navigate(artifact)
    baseline = browser.workspace()
    assert baseline != expected

    browser.open_encrypted(encrypted)
    browser.password("Wrong synthetic password")
    browser.idle()
    assert browser.workspace() == baseline

    print("WRONG_PASSWORD_PRESERVATION_GATE=PASS")

    browser.open_encrypted(encrypted)
    wait_for(
        lambda: browser.js(
            'return document.getElementById("passwordDialog").open'
        ),
        "password cancellation dialog",
    )
    browser.click("passwordCancel")
    browser.idle()
    assert browser.workspace() == baseline

    print("CANCELLATION_GATE=PASS")

    browser.open_encrypted(encrypted)
    browser.password(PASSWORD)
    assert "sostituire" in browser.alert().lower()
    browser.idle()
    assert browser.workspace() == expected

    print("NATIVE_ROUNDTRIP_GATE=PASS")
    print("PASSWORD_CLEANUP_GATE=PASS")
    return encrypted, expected



def start_web_server(artifact):
    content = artifact.read_bytes()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path != "/CashFlow-web.html":
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(content)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()

    url = f"http://127.0.0.1:{server.server_port}/CashFlow-web.html"
    return server, worker, url


def open_document(browser, encrypted, expected, accept=True):
    baseline = browser.workspace()
    browser.open_encrypted(encrypted)
    browser.password(PASSWORD)

    message = browser.alert(accept=accept)
    assert "sostituire" in message.lower()

    browser.idle()
    assert browser.workspace() == (expected if accept else baseline)


def run_web(browser, url, encrypted, expected, directory, local):
    browser.command("POST", "/url", {"url": url})

    assert browser.js("return isSecureContext && !!crypto.subtle")
    baseline = browser.workspace()
    assert baseline != expected

    # Synthetic marker detects unexpected storage changes.
    storage_before = browser.js("""
        return Object.keys(localStorage).sort().map(
            key => [key, localStorage.getItem(key)]
        );
    """)

    open_document(browser, encrypted, expected, accept=False)
    assert browser.workspace() == baseline
    print("WEB_DECLINED_REPLACEMENT_GATE=PASS")

    # Change an actual ciphertext byte without breaking envelope syntax.
    import base64

    envelope = json.loads(encrypted.read_text(encoding="utf-8"))
    encoded = envelope["ciphertext"]
    ciphertext = bytearray(
        base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
    )
    ciphertext[0] ^= 1
    envelope["ciphertext"] = (
        base64.urlsafe_b64encode(ciphertext).decode().rstrip("=")
    )

    # Noncanonical envelope: reject before password acquisition.
    noncanonical = directory / "noncanonical.cashflow.enc"
    noncanonical.write_text(
        json.dumps(envelope), encoding="utf-8"
    )

    browser.open_encrypted(noncanonical)

    wait_for(
        lambda: browser.js("""
            return document.getElementById("operationStatus")
                .textContent.trim()
                === "Apertura cifrata non riuscita: file o envelope cifrato non valido.";
        """),
        "noncanonical envelope rejection",
    )

    browser.idle()
    assert browser.workspace() == baseline
    print("WEB_NONCANONICAL_ENVELOPE_GATE=PASS")

    # Canonical envelope: altered ciphertext must reach authentication.
    tampered = directory / "tampered.cashflow.enc"
    canonical = json.dumps(envelope, separators=(",", ":"))
    tampered.write_text(canonical, encoding="utf-8")

    original_envelope = json.loads(
        encrypted.read_text(encoding="utf-8")
    )

    assert list(envelope) == list(original_envelope)
    assert envelope["ciphertext"] != original_envelope["ciphertext"]
    assert len(envelope["ciphertext"]) == len(
        original_envelope["ciphertext"]
    )

    for field in original_envelope:
        if field != "ciphertext":
            assert envelope[field] == original_envelope[field]

    browser.open_encrypted(tampered)
    browser.password(PASSWORD)
    browser.idle()

    status = browser.js("""
        return document.getElementById("operationStatus")
            .textContent.trim();
    """)

    assert status == (
        "Apertura cifrata non riuscita: password errata, "
        "decifratura non riuscita o documento finanziario non valido."
    ), status

    assert browser.workspace() == baseline

    print("WEB_TAMPER_AUTHENTICATION_GATE=PASS")
    print("WEB_TAMPER_PRESERVATION_GATE=PASS")

    open_document(browser, encrypted, expected)
    print("LOCAL_TO_WEB_GATE=PASS")

    # Preserve the Local download and free the canonical filename.
    local_export = directory / "local-export.cashflow.enc"
    encrypted.rename(local_export)

    browser.click("saveEncrypted")
    browser.password(PASSWORD, exporting=True)
    browser.idle()

    web_export = directory / "document.cashflow.enc"

    wait_for(
        lambda: web_export.is_file()
            and web_export.stat().st_size > 0
            and not list(directory.glob("*.part")),
        "Web native encrypted download",
    )

    raw = web_export.read_text(encoding="utf-8")
    exported = json.loads(raw)
    assert exported["format"] == "cashflow-encrypted"
    assert exported["suite"] == "PBKDF2-SHA256-A256GCM"
    assert exported["iterations"] == 600000
    assert PASSWORD not in raw
    assert "Entrata sintetica" not in raw
    assert browser.workspace() == expected
    assert web_export.read_bytes() != local_export.read_bytes()

    print("WEB_ENCRYPTED_DOWNLOAD_GATE=PASS")

    browser.command("POST", "/url", {"url": url})
    assert browser.workspace() == baseline

    open_document(browser, web_export, expected)
    print("WEB_NATIVE_ROUNDTRIP_GATE=PASS")

    # Observe public controls and verify no new plaintext output.
    files_before = sorted(p.name for p in directory.iterdir())

    for control in ("save", "restore", "download", "downloadCSV"):
        state = browser.js("""
            const el = document.getElementById(arguments[0]);
            return el ? {
                disabled: el.disabled,
                hidden: el.hidden || el.getClientRects().length === 0
            } : null;
        """, control)

        assert state is None or state["disabled"] or state["hidden"], (
            f"Web plaintext control available: {control}"
        )

    assert sorted(p.name for p in directory.iterdir()) == files_before

    storage_after = browser.js("""
        return Object.keys(localStorage).sort().map(
            key => [key, localStorage.getItem(key)]
        );
    """)

    assert storage_after == storage_before
    print("WEB_PLAINTEXT_UI_RESTRICTIONS_GATE=PASS")
    print("WEB_STORAGE_UNCHANGED_GATE=PASS")

    browser.navigate(local)
    assert browser.workspace() != expected

    open_document(browser, web_export, expected)
    print("WEB_TO_LOCAL_GATE=PASS")
    print("WEB_BROWSER_SUITE=PASS")


SMART_TEXT = chr(10).join((
    "Data;Descrizione;Importo",
    "01/12/2026;R3 synthetic;0,01",
))


def run_r3(browser, edition):
    prefix = edition.upper()

    # Synthetic boundary: each account is valid independently,
    # but the imported cent would overflow the consolidated model.
    boundary = {
        "version": 2,
        "accounts": [
            {
                "name": name,
                "data": {
                    "version": 1,
                    "start": "2026-12-01",
                    "end": "2026-12-01",
                    "initial": amount,
                    "daily": 0,
                    "events": [],
                },
            }
            for name, amount in [
                ("Synthetic A", 9007199254740990),
                ("Synthetic B", 1),
            ]
        ],
    }

    # Positive control: the same imported cent is admissible
    # when the consolidated balance has one cent of headroom.
    positive = json.loads(json.dumps(boundary))
    positive["accounts"][1]["data"]["initial"] = 0

    browser.js("loadWorkspace(arguments[0]);", positive)
    positive_before = browser.workspace()

    browser.js("importText(arguments[0]);", SMART_TEXT)

    assert browser.js("""
        return document.getElementById("smartImportDialog").open
            && !document.getElementById("smartImportConfirm").disabled;
    """), "Valid boundary preview rejected"

    assert browser.workspace() == positive_before

    browser.click("smartImportCancel")
    browser.idle()

    print(prefix + "_R3_BOUNDARY_POSITIVE_CONTROL_GATE=PASS")

    # Negative control: adding one cent to the second account
    # makes the identical import exceed MAX_SAFE_INTEGER.
    browser.js("loadWorkspace(arguments[0]);", boundary)
    before = browser.workspace()

    browser.js("importText(arguments[0]);", SMART_TEXT)

    assert browser.js("""
        return document.getElementById("smartImportDialog").open
            && document.getElementById("smartImportConfirm").disabled;
    """)

    browser.js("""
        document.getElementById("smartImportConfirm").onclick();
    """)

    assert browser.workspace() == before
    assert not browser.js("return document.body.inert")

    browser.click("smartImportCancel")
    browser.idle()

    print(prefix + "_R3_CONSOLIDATED_OVERFLOW_GATE=PASS")

    # Recoverable render fault and arbitrary exception provenance.
    browser.js("loadWorkspace(arguments[0]);", FIXTURE)
    before = browser.workspace()

    browser.js("importText(arguments[0]);", SMART_TEXT)

    assert browser.js("""
        return document.getElementById("smartImportDialog").open
            && !document.getElementById("smartImportConfirm").disabled;
    """)

    result = browser.js("""
        const table = document.getElementById("events");
        const original = table.insertRow;

        let attempts = 0;
        let messageReads = 0;

        const fault = new Error();

        Object.defineProperty(fault, "message", {
            get() {
                messageReads++;
                return "R3_SYNTHETIC_PRIVATE_MARKER";
            }
        });

        table.insertRow = function(...args) {
            if (++attempts === 1) throw fault;
            return original.apply(this, args);
        };

        try {
            document.getElementById("smartImportConfirm").onclick();
        } finally {
            table.insertRow = original;
        }

        return {
            attempts,
            messageReads,
            open: document.getElementById("smartImportDialog").open,
            disabled:
                document.getElementById("smartImportConfirm").disabled,
            summary:
                document.getElementById("smartImportSummary").textContent,
            blocked: document.body.inert,
            markerVisible:
                document.body.innerText.includes(
                    "R3_SYNTHETIC_PRIVATE_MARKER"
                )
        };
    """)

    assert result["attempts"] >= 2, result
    assert result["messageReads"] == 0, result
    assert result["open"], result
    assert not result["disabled"], result
    assert not result["blocked"], result
    assert not result["markerVisible"], result
    assert "workspace precedente ripristinato" in result["summary"]
    assert browser.workspace() == before

    print(prefix + "_R3_RENDER_ROLLBACK_GATE=PASS")
    print(prefix + "_R3_EXCEPTION_CONTAINMENT_GATE=PASS")

    browser.click("smartImportConfirm")
    browser.idle()

    after = browser.workspace()

    expected = json.loads(json.dumps(before))
    expected["accounts"][0]["data"]["events"].append({
        "date": "2026-12-01",
        "label": "R3 synthetic",
        "amount": 1,
    })

    assert after == expected, (after, expected)

    assert browser.js("""
        return !document.getElementById("smartImportDialog").open;
    """)

    print(prefix + "_R3_SINGLE_RETRY_GATE=PASS")

    # An active encrypted export must exclude competing mutations.
    before = browser.workspace()

    browser.click("saveEncrypted")

    wait_for(
        lambda: browser.js("""
            return document.getElementById("passwordDialog").open;
        """),
        "R3 exclusive password operation",
    )

    result = browser.js("""
        const status = document.getElementById("operationStatus");
        const previous = status.textContent;

        document.getElementById("addAccount").onclick();
        document.getElementById("saveEncrypted").onclick();

        return {
            passwordOpen:
                document.getElementById("passwordDialog").open,
            controlsInert:
                document.getElementById("workspaceControls").inert,
            statusUnchanged: status.textContent === previous
        };
    """)

    assert result["passwordOpen"], result
    assert result["controlsInert"], result
    assert result["statusUnchanged"], result

    browser.click("passwordCancel")
    browser.idle()
    assert browser.workspace() == before

    print(prefix + "_R3_EXCLUSIVE_OPERATION_GATE=PASS")
    print(prefix + "_R3_BROWSER_SUITE=PASS")


def run_final_r3(browser, edition):
    browser.js("loadWorkspace(arguments[0]);", FIXTURE)
    before = browser.workspace()

    if edition == "web":
        result = browser.js("""
            const calls = [];
            const restorers = [];

            function intercept(object, key, label) {
                const descriptor =
                    Object.getOwnPropertyDescriptor(object, key);

                Object.defineProperty(object, key, {
                    configurable: true,
                    writable: true,
                    value: function() {
                        calls.push(label);
                        throw new Error("Forbidden synthetic effect");
                    }
                });

                restorers.push(() => {
                    if (descriptor)
                        Object.defineProperty(object, key, descriptor);
                    else
                        delete object[key];
                });
            }

            try {
                for (const key of [
                    "getItem", "setItem", "removeItem", "clear", "key"
                ])
                    intercept(Storage.prototype, key, "storage:" + key);

                intercept(URL, "createObjectURL", "objectURL");
                intercept(
                    HTMLAnchorElement.prototype, "click", "anchorClick"
                );

                intercept(window, "Blob", "Blob");

                const handlers = [];

                for (const id of [
                    "save", "restore", "download", "downloadCSV"
                ]) {
                    const node = document.getElementById(id);

                    if (node && typeof node.onclick === "function") {
                        node.onclick();
                        handlers.push(id);
                    }
                }

                return {calls, handlers};
            } finally {
                for (const restore of restorers.reverse())
                    restore();
            }
        """)

        assert set(result["handlers"]) == {
            "save", "restore", "download", "downloadCSV"
        }, result

        assert result["calls"] == [], result
        assert browser.workspace() == before
        browser.idle()

        print("WEB_R3_DIRECT_PLAINTEXT_RESTRICTIONS_GATE=PASS")
        print("WEB_R3_STORAGE_METHOD_ISOLATION_GATE=PASS")
        return

    # Native resource creation fault with a sensitive message getter.
    result = browser.js("""
        const original = URL.createObjectURL;

        let calls = 0;
        let messageReads = 0;

        const fault = new Error();

        Object.defineProperty(fault, "message", {
            get() {
                messageReads++;
                return "R3_SYNTHETIC_DOWNLOAD_SECRET";
            }
        });

        URL.createObjectURL = function() {
            calls++;
            throw fault;
        };

        try {
            document.getElementById("download").onclick();

            return {
                calls,
                messageReads,
                status:
                    document.getElementById("storageStatus").textContent,
                markerVisible:
                    document.body.innerText.includes(
                        "R3_SYNTHETIC_DOWNLOAD_SECRET"
                    )
            };
        } finally {
            URL.createObjectURL = original;
        }
    """)

    assert result["calls"] == 1, result
    assert result["messageReads"] == 0, result
    assert not result["markerVisible"], result
    assert "non riuscita" in result["status"], result
    assert browser.workspace() == before
    browser.idle()

    print("LOCAL_R3_DOWNLOAD_EXCEPTION_GATE=PASS")

    # Preserve native Blob, URL creation and anchor activation.
    # Capture only the cleanup callback for deterministic scheduling.
    result = browser.js("""
        const originalTimer = window.setTimeout;
        const originalCreate = URL.createObjectURL;
        const originalClick = HTMLAnchorElement.prototype.click;

        const probe = {
            timers: [],
            urls: [],
            clicks: 0
        };

        window.__r3CleanupProbe = probe;

        window.setTimeout = function(callback, delay, ...args) {
            if (delay === 1000 && typeof callback === "function") {
                probe.timers.push(() => callback(...args));
                return 0;
            }

            return originalTimer.call(window, callback, delay, ...args);
        };

        URL.createObjectURL = function(...args) {
            const url = originalCreate.apply(this, args);
            probe.urls.push(url);
            return url;
        };

        HTMLAnchorElement.prototype.click = function(...args) {
            probe.clicks++;
            return originalClick.apply(this, args);
        };

        try {
            document.getElementById("download").onclick();

            return {
                timers: probe.timers.length,
                urls: probe.urls.length,
                clicks: probe.clicks
            };
        } finally {
            window.setTimeout = originalTimer;
            URL.createObjectURL = originalCreate;
            HTMLAnchorElement.prototype.click = originalClick;
        }
    """)

    assert result == {
        "timers": 1, "urls": 1, "clicks": 1
    }, result

    browser.idle()
    browser.click("saveEncrypted")

    wait_for(
        lambda: browser.js("""
            return document.getElementById("passwordDialog").open;
        """),
        "new encrypted operation before old cleanup",
    )

    result = browser.js("""
        const probe = window.__r3CleanupProbe;
        const originalRevoke = URL.revokeObjectURL;

        const operationStatus =
            document.getElementById("operationStatus");
        const storageStatus =
            document.getElementById("storageStatus");

        const previousOperation = operationStatus.textContent;
        const previousStorage = storageStatus.textContent;

        let calls = 0;
        let messageReads = 0;
        let correctURL = false;

        const fault = new Error();

        Object.defineProperty(fault, "message", {
            get() {
                messageReads++;
                return "R3_SYNTHETIC_CLEANUP_SECRET";
            }
        });

        URL.revokeObjectURL = function(url) {
            calls++;
            correctURL = url === probe.urls[0];
            throw fault;
        };

        try {
            probe.timers[0]();

            return {
                calls,
                correctURL,
                messageReads,
                passwordOpen:
                    document.getElementById("passwordDialog").open,
                controlsInert:
                    document.getElementById("workspaceControls").inert,
                operationUnchanged:
                    operationStatus.textContent === previousOperation,
                storageUnchanged:
                    storageStatus.textContent === previousStorage,
                markerVisible:
                    document.body.innerText.includes(
                        "R3_SYNTHETIC_CLEANUP_SECRET"
                    )
            };
        } finally {
            URL.revokeObjectURL = originalRevoke;

            for (const url of probe.urls)
                originalRevoke.call(URL, url);

            delete window.__r3CleanupProbe;
        }
    """)

    assert result == {
        "calls": 1,
        "correctURL": True,
        "messageReads": 0,
        "passwordOpen": True,
        "controlsInert": True,
        "operationUnchanged": True,
        "storageUnchanged": True,
        "markerVisible": False,
    }, result

    browser.click("passwordCancel")
    browser.idle()

    assert browser.workspace() == before

    print("LOCAL_R3_DELAYED_CLEANUP_ISOLATION_GATE=PASS")

def main():
    artifact = (Path.cwd() / "CashFlow-local.html").resolve()
    assert artifact.is_file()

    with tempfile.TemporaryDirectory(
        prefix="browser-", dir=ROOT / "harness"
    ) as temporary:
        directory = Path(temporary)
        browser = Browser(directory)
        try:
            browser.start()
            encrypted, expected = run_local(
                browser, artifact, directory
            )

            server, worker, url = start_web_server(
                artifact.with_name("CashFlow-web.html")
            )
            try:
                run_web(
                    browser, url, encrypted, expected,
                    directory, artifact,
                )

                browser.navigate(artifact)
                run_r3(browser, "local")
                run_final_r3(browser, "local")

                browser.command("POST", "/url", {"url": url})
                run_r3(browser, "web")
                run_final_r3(browser, "web")

            finally:
                server.shutdown()
                server.server_close()
                worker.join(timeout=5)
                assert not worker.is_alive()

            print("HTTP_SERVER_CLEANUP_GATE=PASS")
        finally:
            browser.close()

    print("BROWSER_CLEANUP_GATE=PASS")
    print("LOCAL_WEB_BROWSER_SUITE=PASS")


if __name__ == "__main__":
    main()
