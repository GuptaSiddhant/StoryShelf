# ZAP packaged-scan hook for the nightly scan (#1652): loads spread-clients.js as an httpsender
# script once ZAP has started, so every request the scan sends carries its own X-Forwarded-For.
# Used as `--hook=/zap/wrk/hook.py` with this directory mounted at /zap/wrk.


def zap_started(zap, target):
    zap.script.load(
        "spread-clients",
        "httpsender",
        "Graal.js",
        "/zap/wrk/spread-clients.js",
    )
    zap.script.enable("spread-clients")
