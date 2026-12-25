#!/bin/bash
set -e
pnpm install --frozen-lockfile
pnpm --filter @workspace/api-spec run codegen

# Guard: task agents sometimes add `export * from "./generated/types"` to
# api-zod/src/index.ts, which creates duplicate-export errors because
# generated/api.ts already re-exports everything from generated/types/.
# Restore the canonical form if the problematic line is present.
INDEX="lib/api-zod/src/index.ts"
if grep -q 'export \* from "./generated/types"' "$INDEX"; then
  echo "Fixing duplicate export in $INDEX..."
  cat > "$INDEX" << 'EOF'
export * from "./generated/api";
export type { AuthUser } from "./generated/types/authUser";
export {
  type OverhypeAspectRatio,
  OVERHYPE_ASPECT_RATIOS,
  TEMPLATE_RENDER_SCALE,
  DEFAULT_OVERHYPE_ASPECT_RATIO,
} from "./overhypeAspectRatios";
EOF
fi

# Guard: orval v8.5.3 sometimes emits an empty api.ts for api-client-react
# (TS2306 "not a module" when anything re-exports it).  If the file is empty
# after codegen, restore it from the most-recent git commit that had content.
API_TS="lib/api-client-react/src/generated/api.ts"
if [ ! -s "$API_TS" ]; then
  echo "WARNING: $API_TS is empty after codegen — restoring from git history..."
  RESTORE_HASH=""
  while IFS= read -r hash; do
    byte_count=$(git show "$hash":"$API_TS" 2>/dev/null | wc -c)
    if [ "$byte_count" -gt 100 ]; then
      RESTORE_HASH="$hash"
      break
    fi
  done < <(git log --format="%H" -- "$API_TS")

  if [ -n "$RESTORE_HASH" ]; then
    git show "$RESTORE_HASH":"$API_TS" > "$API_TS"
    echo "Restored $API_TS from $RESTORE_HASH ($(wc -l < "$API_TS") lines)"
  else
    echo "ERROR: Could not find a non-empty version of $API_TS in git history"
    exit 1
  fi
fi

# Guard: orval v8.5.3 sometimes emits an empty index.ts for api-client-react
# (TS2306 "not a module" when downstream packages like lib/replit-auth-web
# re-export it).  If the file is empty after codegen, restore the canonical
# barrel export.
INDEX_TS="lib/api-client-react/src/index.ts"
if [ ! -s "$INDEX_TS" ]; then
  echo "WARNING: $INDEX_TS is empty after codegen — restoring canonical barrel..."
  cat > "$INDEX_TS" << 'EOF'
export * from "./generated/api";
export * from "./generated/api.schemas";
export { setBaseUrl, setAuthTokenGetter } from "./custom-fetch";
export type { AuthTokenGetter } from "./custom-fetch";
EOF
fi

# Force clean tsc rebuilds by removing incremental caches first.
# With composite:true, tsc trusts tsbuildinfo and skips recompilation even
# when dist/ outputs are stale/empty — deleting the cache ensures a full
# rebuild every time so dist/index.d.ts is never left empty.
rm -f \
  lib/api-zod/tsconfig.tsbuildinfo \
  lib/api-client-react/tsconfig.tsbuildinfo \
  lib/replit-auth-web/tsconfig.tsbuildinfo

pnpm tsc -p lib/api-zod/tsconfig.json
pnpm tsc -p lib/api-client-react/tsconfig.json
pnpm tsc -p lib/replit-auth-web/tsconfig.json
pnpm --filter './lib/**' --if-present run build

# Explicitly rebuild the @workspace/db package so that TypeScript consumers
# (e.g. api-server) always pick up the latest schema types after a merge.
pnpm --filter @workspace/db exec tsc -p tsconfig.json

pnpm --filter @workspace/db run migrate

pnpm --filter @workspace/scripts run seed

# Clean up stale task-agent git remotes and branches.
# subrepl-2dbyp1qx is the GitHub remote — never remove it.
KEEP_REMOTE="subrepl-2dbyp1qx"
for remote in $(git remote | grep '^subrepl-' || true); do
  if [ "$remote" = "$KEEP_REMOTE" ]; then
    continue
  fi
  echo "Removing stale remote: $remote"
  git remote remove "$remote"
done

for branch in $(git branch --format='%(refname:short)' | grep '^subrepl-' || true); do
  if [ "$branch" = "$KEEP_REMOTE" ]; then
    continue
  fi
  echo "Removing stale branch: $branch"
  git branch -D "$branch"
done
