#!/usr/bin/env bash
# Runs INSIDE the node:22-bookworm container started by scripts/deploy/linux-prebuilt.ps1.
# One clean Linux production build of the committed code, output checks, then ONE prebuilt deploy.
# See docs/deployment.md. Do not run this on the host and do not edit it per deployment.
#
# Mounts:   /in  (read-only)  src.tar, project.json, env.production.local, this script
#           /out (writable)   status + logs
# Env:      VERCEL_TOKEN, VERCEL_ORG_ID, VERCEL_PROJECT_ID  (passed with --env-file, deleted by the launcher)
#           STAGE=all (default) | build | deploy
#           build = same Linux build as all, then stop before deploy
#           deploy = reuse the build already in /work, e.g. after a token problem
#           REQUIRED_FUNCS="functions/[locale]/live/[token].func ..."  (optional, space separated, relative to .vercel/output)
set -u
OUT=/out
STAGE="${STAGE:-all}"
REQUIRED_FUNCS="${REQUIRED_FUNCS:-}"

echo "RUNNING" > "$OUT/status"
date -u +%FT%TZ > "$OUT/started_at"

step() { echo "$(date -u +%T) $*" >> "$OUT/steps.log"; }
fail() { echo "$1" > "$OUT/status"; step "FAILED: $1"; exit 1; }

if [ "$STAGE" = "all" ] || [ "$STAGE" = "build" ]; then
  step "extract source"
  mkdir -p /work && cd /work || fail "FAILED_SETUP"
  tar -xf /in/src.tar || fail "FAILED_EXTRACT"
  mkdir -p .vercel
  cp /in/project.json .vercel/project.json
  cp /in/env.production.local .vercel/.env.production.local
  [ -f .env.local ] && fail "FAILED_LOCAL_ENV_PRESENT"

  step "node $(node -v) npm $(npm -v)"
  step "install vercel cli"
  npm i -g vercel@65.2.0 --silent > "$OUT/cli-install.log" 2>&1 || fail "FAILED_CLI_INSTALL"

  export NODE_OPTIONS="--max-old-space-size=12288"
  export NEXT_TELEMETRY_DISABLED=1

  step "vercel build --prod"
  vercel build --prod --yes > "$OUT/build.log" 2>&1
  rc=$?
  echo $rc > "$OUT/build.exit"
  step "build exit=$rc"
  [ $rc -eq 0 ] || fail "FAILED_BUILD"
else
  cd /work || fail "FAILED_NO_WORKDIR"
  npm ls -g vercel > /dev/null 2>&1 || npm i -g vercel@65.2.0 --silent > "$OUT/cli-install.log" 2>&1 || fail "FAILED_CLI_INSTALL"
fi

step "output checks"
cat > /tmp/check.cjs <<'EOF'
const fs = require('fs');
const path = require('path');
const root = path.resolve('.vercel/output');
const problems = [];
const funcs = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isSymbolicLink()) {
      const target = fs.readlinkSync(full);
      if (target.includes('\\')) problems.push('symlink with backslash: ' + full);
      if (!fs.existsSync(full)) problems.push('dangling symlink: ' + full);
    } else if (e.isDirectory()) {
      if (e.name.endsWith('.func')) funcs.push(full);
      walk(full);
    }
  }
})(root);
for (const f of funcs) if (!fs.existsSync(path.join(f, '.vc-config.json'))) problems.push('func without .vc-config: ' + f);
// Vercel rejects route transforms with characters outside this set (Windows paths contain backslashes).
const pattern = /^[a-zA-Z0-9_ :;.,"'?!(){}\[\]@<>=+*#$&`|~\^%/-]+$/;
const cfgPath = path.join(root, 'config.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
// @vercel/next emits one route per Server Action. Each entry matches every URL
// and only sets the observability header x-server-action-name. The action id
// already travels in the next-action header, so the entry makes no routing
// decision, but Vercel counts it toward the 2048 route limit. Drop only that
// exact shape. Real pages, rewrites, redirects and headers stay.
const beforeRoutes = (cfg.routes || []).length;
cfg.routes = (cfg.routes || []).filter((route) => {
  const transform = Array.isArray(route.transforms) ? route.transforms : [];
  const has = Array.isArray(route.has) ? route.has : [];
  const actionLabel = route.src === '/(.*)'
    && !route.dest
    && !route.headers
    && !route.status
    && !route.handle
    && has.length === 1
    && has[0].type === 'header'
    && has[0].key === 'next-action'
    && typeof has[0].value === 'string'
    && transform.length === 1
    && transform[0].type === 'request.headers'
    && transform[0].op === 'set'
    && transform[0].target
    && transform[0].target.key === 'x-server-action-name';
  return !actionLabel;
});
const removedActionRoutes = beforeRoutes - cfg.routes.length;
if (removedActionRoutes > 0) {
  fs.writeFileSync(cfgPath, JSON.stringify(cfg));
}
const routes = cfg.routes;
const byKind = {};
const samples = [];
for (const r of routes) {
  const kind = r.handle ? 'handle:' + r.handle : r.status ? 'status' : (r.headers && !r.dest) ? 'header' : r.dest ? 'rewrite' : r.src ? 'match' : 'other';
  byKind[kind] = (byKind[kind] || 0) + 1;
  if (samples.length < 12) samples.push({ kind, src: r.src || null, dest: r.dest || null, handle: r.handle || null });
}
const localeHits = { 'he-IL': 0, en: 0, ar: 0, ru: 0, localeParam: 0, blob: 0 };
const families = {};
const markers = { rsc: 0, segment: 0, nextData: 0, middleware: 0, check: 0, continue: 0 };
for (const r of routes) {
  const blob = JSON.stringify(r);
  if (blob.includes('he-IL')) localeHits['he-IL']++;
  if (blob.includes('locale')) localeHits.localeParam++;
  localeHits.blob++;
  if (blob.includes('.rsc')) markers.rsc++;
  if (blob.includes('segment')) markers.segment++;
  if (blob.includes('_next/data')) markers.nextData++;
  if (r.middlewarePath) markers.middleware++;
  if (r.check) markers.check++;
  if (r.continue) markers.continue++;
  const src = String(r.src || r.handle || '');
  const family = src
    .replace(/\(\?<[^>]+>[^)]*\)/g, 'P')
    .replace(/\[[^\]]{0,40}\]/g, 'C')
    .replace(/\{[0-9,]+\}/g, 'N')
    .slice(0, 140);
  families[family] = (families[family] || 0) + 1;
}
const topFamilies = Object.entries(families).sort((a, b) => b[1] - a[1]).slice(0, 25)
  .map(([family, count]) => ({ count, family }));
let manifest = null;
const manifestPath = path.resolve('.next/routes-manifest.json');
if (fs.existsSync(manifestPath)) {
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest = {
    staticRoutes: (m.staticRoutes || []).length,
    dynamicRoutes: (m.dynamicRoutes || []).length,
    dataRoutes: (m.dataRoutes || []).length,
    headers: (m.headers || []).length,
    redirects: (m.redirects || []).length,
    rewritesBefore: (m.rewrites && m.rewrites.beforeFiles || []).length,
    rewritesAfter: (m.rewrites && m.rewrites.afterFiles || []).length,
    rewritesFallback: (m.rewrites && m.rewrites.fallback || []).length,
  };
}
const census = {
  routes: routes.length,
  beforeActionLabelStrip: beforeRoutes,
  removedActionLabelRoutes: removedActionRoutes,
  limit: 2048,
  headroomTarget: 1900,
  byKind,
  localeHits,
  markers,
  manifest,
  topFamilies,
  samples,
};
fs.writeFileSync('/out/route-census.json', JSON.stringify(census, null, 2));
fs.writeFileSync('/out/routes-min.json', JSON.stringify(routes.map((r) => ({
  src: r.src ? String(r.src).slice(0, 180) : undefined,
  dest: r.dest ? String(r.dest).slice(0, 140) : undefined,
  handle: r.handle,
  status: r.status,
  check: r.check || undefined,
  continue: r.continue || undefined,
  middleware: r.middlewarePath || undefined,
})), null, 0));
console.log('VERCEL_ROUTES ' + routes.length + ' (removed ' + removedActionRoutes + ' server-action label routes from ' + beforeRoutes + ')');
if (routes.length >= 2048) problems.push('vercel route table ' + routes.length + ' reaches the 2048 limit');
else if (routes.length > 1900) console.log('WARN vercel routes above the 1900 headroom target: ' + routes.length);
let transformArgs = 0;
for (const r of cfg.routes || []) {
  for (const t of r.transforms || []) {
    for (const a of Array.isArray(t.args) ? t.args : [t.args]) {
      if (typeof a !== 'string') continue;
      transformArgs++;
      if (!pattern.test(a)) problems.push('route transform arg not allowed: ' + a.slice(0, 80));
    }
  }
}
// Raw scan of every json for Windows paths / private env references.
const bad = [/[A-Za-z]:\\\\/, /[\\/]Users[\\/]/, /\.env\.local/, /aside-for-prebuilt/, /\.env\.production\.local/];
(function scan(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) scan(full);
    else if (e.name.endsWith('.json')) {
      const text = fs.readFileSync(full, 'utf8');
      for (const re of bad) if (re.test(text)) problems.push('json reference ' + re + ' in ' + full);
    }
  }
})(root);
const required = (process.env.REQUIRED_FUNCS || '').split(/\s+/).filter(Boolean);
const missing = required.filter((m) => !fs.existsSync(path.join(root, m)));
for (const m of missing) problems.push('missing function: ' + m);
if (funcs.length === 0) problems.push('no functions in output');
console.log(JSON.stringify({ funcs: funcs.length, transformArgs, requiredChecked: required.length, missing, problems: problems.length }));
if (problems.length) {
  console.log(problems.slice(0, 15).join('\n'));
  process.exit(2);
}
EOF
export REQUIRED_FUNCS
node /tmp/check.cjs > "$OUT/checks.log" 2>&1
crc=$?
step "checks exit=$crc"
[ $crc -eq 0 ] || fail "FAILED_OUTPUT_CHECKS"

# No env files and no token anywhere in what is about to be uploaded.
[ "$(find .vercel/output \( -name '.env*' -o -name '*.env' \) | wc -l)" = "0" ] || fail "FAILED_ENV_FILES_IN_OUTPUT"
[ "$(grep -rlF "$VERCEL_TOKEN" .vercel/output 2>/dev/null | wc -l)" = "0" ] || fail "FAILED_TOKEN_IN_OUTPUT"

# STAGE=build is the local working-tree build. It stops after the output checks and does not deploy.
if [ "$STAGE" = "build" ]; then
  echo "BUILT" > "$OUT/status"
  step "local build finished; deploy not run"
  exit 0
fi

# --archive=tgz uploads ONE compressed archive instead of thousands of files: the per-file upload quota of the
# Vercel plan ("api-upload-free", 5000 files / 24 h) is no longer consumed by every deployment.
step "vercel deploy --prebuilt --prod --archive=tgz"
vercel deploy --prebuilt --prod --archive=tgz --yes > "$OUT/deploy.log" 2>&1
drc=$?
echo $drc > "$OUT/deploy.exit"
step "deploy exit=$drc"
[ $drc -eq 0 ] || fail "FAILED_DEPLOY"
echo "SUCCEEDED" > "$OUT/status"
step "done"
