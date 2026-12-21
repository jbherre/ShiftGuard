import * as React from 'react';
import { Button } from 'azure-devops-ui/Button';
import { Panel } from 'azure-devops-ui/Panel';
import { exceptionSnippet, findingStatus } from '../shared/filters.js';
import { safeHttpsUrl, type ReportFinding } from '../shared/report.js';
import { SeverityBadge } from './SeverityBadge.js';

export function FindingDetail(props: {
  finding: ReportFinding;
  threshold: string;
  scope?: string;
  onDismiss: () => void;
}): React.ReactElement {
  const f = props.finding;
  const help = safeHttpsUrl(f.helpUri);
  const ticket = safeHttpsUrl(f.suppression?.ticket);
  const snippet = exceptionSnippet(f, new Date());
  const [copied, setCopied] = React.useState(false);
  const status = findingStatus(f, props.threshold, props.scope);

  const copy = (): void => {
    navigator.clipboard.writeText(snippet).then(
      () => {
        setCopied(true);
      },
      () => {
        setCopied(false);
      },
    );
  };

  return (
    <Panel
      onDismiss={props.onDismiss}
      titleProps={{ text: f.ruleId }}
      description={f.title}
      footerButtonProps={[{ text: 'Close', onClick: props.onDismiss }]}
    >
      <div className="sg-detail">
        <p className="sg-detail-badges">
          <SeverityBadge severity={f.severity} />
          <span className={`sg-status sg-status-${status}`}>{status}</span>
          <span className="sg-muted">
            {f.tool}
            {f.toolVersion === undefined ? '' : ` ${f.toolVersion}`} · severity from{' '}
            {f.severitySource}
            {f.score === undefined ? '' : ` · CVSS ${f.score.toFixed(1)}`}
          </span>
        </p>

        {f.file !== undefined && (
          <Field label="Location">
            <code>
              {f.file}
              {f.startLine === undefined ? '' : `:${String(f.startLine)}`}
            </code>
          </Field>
        )}

        {f.package !== undefined && (
          <Field label="Package">
            <code>
              {f.package.name} {f.package.installedVersion ?? ''}
            </code>
            {f.package.fixedVersion !== undefined && (
              <span className="sg-fix"> → fixed in {f.package.fixedVersion}</span>
            )}
          </Field>
        )}

        {f.cve !== undefined && <Field label="Advisory">{f.cve}</Field>}
        {/* Scanner messages repeat package data when it was already parsed above. */}
        {f.message !== '' && f.package === undefined && <Field label="Details">{f.message}</Field>}
        {f.description !== undefined && f.description !== f.message && (
          <Field label="Description">{f.description}</Field>
        )}
        {help !== undefined && (
          <Field label="Rule help">
            <a href={help} target="_blank" rel="noopener noreferrer">
              {help}
            </a>
          </Field>
        )}

        {f.suppression !== undefined ? (
          <section className="sg-detail-section" aria-label="Exception">
            <h3>Suppressed by an exception</h3>
            <dl className="sg-dl">
              <dt>Exception</dt>
              <dd>{f.suppression.exceptionId ?? '(no id)'}</dd>
              <dt>Type</dt>
              <dd>{f.suppression.type}</dd>
              <dt>Reason</dt>
              <dd>{f.suppression.reason}</dd>
              <dt>Approved by</dt>
              <dd>{f.suppression.approvedBy.join(', ')}</dd>
              <dt>Expires</dt>
              <dd>{f.suppression.expires}</dd>
              {ticket !== undefined && (
                <>
                  <dt>Ticket</dt>
                  <dd>
                    <a href={ticket} target="_blank" rel="noopener noreferrer">
                      {ticket}
                    </a>
                  </dd>
                </>
              )}
            </dl>
          </section>
        ) : (
          <section className="sg-detail-section" aria-label="Request an exception">
            <h3>Request an exception</h3>
            <p className="sg-muted">
              Fix the finding when you can. If it is a false positive or the risk is accepted, add
              this entry to <code>shiftguard.yml</code> in a pull request: the security approver
              reviews it there, and it expires on its own.
            </p>
            <pre className="sg-snippet" tabIndex={0}>
              {snippet}
            </pre>
            <Button
              text={copied ? 'Copied' : 'Copy YAML'}
              iconProps={{ iconName: 'Copy' }}
              onClick={copy}
            />
          </section>
        )}

        <p className="sg-muted sg-fingerprint">
          Fingerprint <code>{f.fingerprint}</code>
        </p>
      </div>
    </Panel>
  );
}

function Field(props: { label: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="sg-field">
      <div className="sg-field-label">{props.label}</div>
      <div className="sg-field-value">{props.children}</div>
    </div>
  );
}
