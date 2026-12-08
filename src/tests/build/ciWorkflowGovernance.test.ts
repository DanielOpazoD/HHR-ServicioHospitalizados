import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { collectCiArtifactContractIssues } from '../../../scripts/ciArtifactContractSupport.mjs';

const readText = (relativePath: string) =>
  fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8');

const readPackageScripts = () => {
  const manifest = JSON.parse(readText('package.json'));
  return manifest.scripts as Record<string, string>;
};

const workflowFiles = fs
  .readdirSync(path.join(process.cwd(), '.github', 'workflows'))
  .filter(fileName => fileName.endsWith('.yml') || fileName.endsWith('.yaml'))
  .map(fileName => path.join('.github', 'workflows', fileName));

describe('CI workflow governance', () => {
  it('cancels redundant in-progress PR runs and uses cached CI dependency/Chromium actions', () => {
    const workflow = readText('.github/workflows/ci-cd.yml');

    expect(workflow).toContain('concurrency:');
    expect(workflow).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}");
    expect(workflow).toContain('uses: ./.github/actions/setup-ci-dependencies');
    expect(workflow).toContain('uses: ./.github/actions/setup-ci-chromium');
    expect(fs.existsSync(path.join(process.cwd(), '.github/actions/setup-ci-dependencies/action.yml'))).toBe(
      true
    );
    expect(fs.existsSync(path.join(process.cwd(), '.github/actions/setup-ci-chromium/action.yml'))).toBe(
      true
    );
  });

  it('runs all core PR gates in parallel without serial coverage/telemetry bottlenecks', () => {
    const workflow = readText('.github/workflows/ci-cd.yml');
    const buildJob = workflow.slice(workflow.indexOf('build:'), workflow.indexOf('ci-strict-summary:'));
    const summaryJob = workflow.slice(workflow.indexOf('ci-strict-summary:'));

    expect(workflow).toContain('quality-static:');
    expect(workflow).toContain('run: npm run lint -- --max-warnings 0');
    expect(workflow).toContain('run: npm run typecheck');
    expect(workflow).toContain('run: npm run check:quality');
    expect(workflow).toContain('unit-risk-shards:');
    expect(workflow).toContain('shard: [1, 2, 3, 4]');
    expect(workflow).toContain('clinical-sync-release-gate:');
    expect(workflow).toContain('rules-emulator:');
    expect(workflow).toContain('e2e-critical-emulator:');
    expect(buildJob).toContain('name: build-budget');
    expect(buildJob).toContain('npm run build');
    expect(buildJob).toContain('npm run check:bundle-budget');
    expect(buildJob).toContain('npm run check:chunk-graph');
    expect(buildJob).toContain('npm run ci:preview-smoke:built');
    expect(buildJob).not.toContain('needs:');
    expect(summaryJob).toContain('quality-static');
    expect(summaryJob).toContain('unit-risk-shards');
    expect(summaryJob).toContain('clinical-sync-release-gate');
    expect(summaryJob).toContain('rules-emulator');
    expect(summaryJob).toContain('e2e-critical-emulator');
    expect(summaryJob).toContain('build');
    expect(summaryJob).toContain('permissions: {}');
    expect(workflow).not.toContain('critical-coverage-report:');
    expect(workflow).not.toContain('lighthouse-ci:');
    expect(workflow).not.toContain('ci-runtime-telemetry:');
    expect(workflow).not.toContain('postmerge-evidence:');
    expect(fs.existsSync(path.join(process.cwd(), '.github/workflows/preview.yml'))).toBe(false);
  });

  it('keeps expensive coverage and clinical stability suites in the scheduled nightly workflow', () => {
    const workflow = readText('.github/workflows/nightly-test-runtime.yml');
    const scripts = readPackageScripts();

    expect(workflow).toContain('name: Nightly Test Runtime Governance');
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toContain('schedule:');
    expect(workflow).not.toContain('pull_request:');
    expect(workflow).toContain('npm run report:critical-coverage');
    expect(workflow).toContain('npm run test:sync-load');
    expect(workflow).toContain('npm run test:release-confidence:full');
    expect(workflow).toContain('npm run test:e2e:clinical-stability:ci');
    expect(workflow).toContain('name: test-runtime-governance');
    expect(scripts['check:test-runtime-governance']).toBe(
      'node scripts/check-test-runtime-governance.mjs'
    );
    expect(scripts['report:test-runtime-governance']).toBe(
      'node scripts/report-test-runtime-governance.mjs'
    );
  });

  it('enforces CI artifact contracts without regressions', () => {
    const workflow = readText('.github/workflows/ci-cd.yml');
    const scripts = readPackageScripts();

    expect(scripts['check:ci-artifact-contracts']).toBe(
      'node scripts/check-ci-artifact-contracts.mjs'
    );
    expect(collectCiArtifactContractIssues(workflow)).toEqual([]);
  });

  it('rejects dist artifacts uploaded by jobs that did not build production assets', () => {
    const brokenWorkflow = `
jobs:
  build:
    steps:
      - name: Build production bundle
        run: npm run build
  ci-strict-summary:
    needs: [build]
    steps:
      - name: Upload build artifacts
        uses: actions/upload-artifact@v7
        with:
          name: dist
          path: dist/
  postmerge-evidence:
    needs: [ci-strict-summary]
    steps:
      - name: Download build artifacts
        uses: actions/download-artifact@v7
        with:
          name: dist
          path: dist
`;

    expect(collectCiArtifactContractIssues(brokenWorkflow)).toContain(
      'ci-strict-summary: uploads artifact "dist" without running npm run build earlier in the same job.'
    );
  });

  it('keeps Firefox compatibility out of PR CI unless Firefox becomes a supported browser', () => {
    const workflow = readText('.github/workflows/ci-cd.yml');

    expect(workflow).not.toContain('e2e-firefox-compat');
    expect(workflow).not.toContain('E2E_CRITICAL_BROWSERS: firefox');
    expect(workflow).not.toContain('playwright install --with-deps firefox');
  });

  it('runs the dependency security workflow when the audit scripts change', () => {
    const workflow = readText('.github/workflows/security-audit.yml');

    expect(workflow).toContain('scripts/check-dependency-vulnerabilities.mjs');
    expect(workflow).toContain('scripts/lib/dependencyAuditSupport.mjs');
    expect(workflow).toContain('.github/workflows/security-audit.yml');
  });

  it('deploys explicit Firebase function targets without a sweeping delete pass', () => {
    const workflow = readText('.github/workflows/deploy-functions.yml');
    const targetScript = readText('scripts/list-firebase-function-targets.mjs');

    expect(workflow).toContain('node scripts/list-firebase-function-targets.mjs');
    expect(workflow).toContain('--only "${FUNCTION_TARGETS}"');
    expect(workflow).not.toContain('--only functions \\');
    expect(workflow).toContain('--force');
    expect(targetScript).toContain('functions:');
    expect(targetScript).not.toContain('cleanExpiredPrescriptions');
  });

  it('opts GitHub JavaScript actions into Node 24 before the runner default changes', () => {
    for (const workflowFile of workflowFiles) {
      const workflow = readText(workflowFile);

      expect(workflow).toContain('FORCE_JAVASCRIPT_ACTIONS_TO_NODE24: true');
    }
  });

  it('uses Node 24-native GitHub action majors instead of deprecated Node 20 actions', () => {
    const deprecatedActions = [
      'actions/checkout@v4',
      'actions/setup-node@v4',
      'actions/setup-java@v4',
      'actions/upload-artifact@v4',
    ];

    for (const workflowFile of workflowFiles) {
      const workflow = readText(workflowFile);

      for (const action of deprecatedActions) {
        expect(workflow, `${workflowFile} should not use ${action}`).not.toContain(action);
      }
    }
  });
});
