# uptime

An outside-in uptime check for the Dekimu sites, run on GitHub-hosted runners every 30 minutes.

It sends a GET to each health URL in [`targets.json`](targets.json). A target counts as down only after three failed attempts in a row, 20 seconds apart. A failed attempt is a non-2xx answer, a timeout or a network error. If any target is down, the run fails and GitHub emails the failure. Nothing else is needed to send the alert, so it still arrives when our own hosting, email provider or servers are down.

Each run's results table is in the job summary under [Actions](../../actions/workflows/probe.yml).

```
node probe.mjs    # probe now (Node 24, no dependencies)
node --test       # unit tests
```

The current public status is at [status.dekimu.com](https://status.dekimu.com).

Licensed under [Apache-2.0](LICENSE).
