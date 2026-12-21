// Local harness: renders the tab with a sample report, outside Azure DevOps (no SDK, no auth).
import 'azure-devops-ui/Core/override.css';
import '../build-tab/styles.css';
import * as React from 'react';
import * as ReactDOM from 'react-dom';
import { Surface, SurfaceBackground } from 'azure-devops-ui/Surface';
import { ShiftGuardView } from '../build-tab/ShiftGuardView.js';
import { parseReport, type Report } from '../shared/report.js';

async function main(): Promise<void> {
  const response = await fetch('sample-report.json');
  const report: Report = parseReport(await response.text());
  ReactDOM.render(
    <Surface background={SurfaceBackground.neutral}>
      <ShiftGuardView report={report} />
    </Surface>,
    document.getElementById('root'),
  );
}

void main();
