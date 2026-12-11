from pathlib import Path
import sys

root = Path(__file__).resolve().parent

core = (root / "core/cashflow.mjs").read_text()
core = core.replace("export function ", "function ")

multi = (root / "core/multi-account.mjs").read_text()
multi = multi.replace('import { forecast } from "./cashflow.mjs";', '')
multi = multi.replace("export function ", "function ")

html = (root / "CashFlow.template.html").read_text()
html = html.replace("__CASHFLOW_CORE__", core)
html = html.replace("__MULTI_ACCOUNT_CORE__", multi)

target = root / "CashFlow-0.2.html"
generated = html.encode("utf-8")

if "--check" in sys.argv:
    assert target.read_bytes() == generated, "Build mismatch"
    print("REPRODUCIBLE_BUILD=PASS")
else:
    target.write_bytes(generated)
    print("BUILD=PASS")
