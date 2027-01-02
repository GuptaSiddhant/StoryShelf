# ZAP packaged-scan hook for the nightly scan (#1652): once ZAP has started, it marks that in
# /zap/wrk/zap-started (the workflow reports it when a scan fails, #1701) and loads
# spread-clients.js as an httpsender script, so every request the scan sends carries its own
# X-Forwarded-For. Used as `--hook=/zap/wrk/hook.py` with this directory mounted at /zap/wrk.


def zap_started(zap, target):
    with open("/zap/wrk/zap-started", "w"):
        pass
    zap.script.load(
        "spread-clients",
        "httpsender",
        "Graal.js",
        "/zap/wrk/spread-clients.js",
    )
    zap.script.enable("spread-clients")
