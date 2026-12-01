// Behavioural tests for src/01_core.js (the engine-free gameplay rules).
//
// These replace source-text greps with assertions that actually execute the rules.
// Each regression test names the audit ID it guards (see AUDIT_AND_ROADMAP.md), so
// reintroducing the original defect fails here rather than shipping.
//
// The tests themselves now live in tests/core/<subsystem>.test.js (split by the
// src/01_core.js section they exercise) so a change only needs its own file read
// and run. This file stays the single full-suite entry point used by the ship gate
// (`node --test tests/test_core.js`) and by tests/test_release_build.py.
'use strict';
// Every tests/core/*.test.js file is loaded, so a new subsystem file joins the gate
// without editing this list.
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, 'core');
for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.test.js')).sort()) {
  require(path.join(dir, f));
}
