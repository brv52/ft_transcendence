import type { DeploySummary } from '@flaghub/shared';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LabTopology } from './LabTopology';

const lab: DeploySummary = {
  kind: 'LAB',
  security: 'MACHINE',
  attackbox: true,
  hosts: [
    { name: 'web', entry: true, exposed: true },
    { name: 'db', entry: false, exposed: false },
    { name: 'admin', entry: false, exposed: false },
  ],
};

describe('LabTopology', () => {
  it('splits hosts into reachable and internal', () => {
    render(<LabTopology deploy={lab} />);
    const fig = screen.getByRole('group', { name: 'Lab topology' });
    const reachable = within(fig).getByRole('group', { name: 'Reachable from your attackbox' });
    const internal = within(fig).getByRole('group', { name: 'Internal' });
    expect(within(reachable).getByText('web')).toBeInTheDocument();
    expect(within(reachable).getByText('(entry)')).toBeInTheDocument();
    expect(within(internal).getByText('db')).toBeInTheDocument();
    expect(within(internal).getByText('admin')).toBeInTheDocument();
    expect(within(reachable).queryByText('db')).toBeNull();
  });

  it('renders nothing for non-lab deployments', () => {
    const { container } = render(
      <LabTopology
        deploy={{
          kind: 'SINGLE',
          security: 'STRICT',
          attackbox: false,
          hosts: [{ name: 'main', entry: true, exposed: true }],
        }}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
