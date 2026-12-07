import { I18nextProvider } from 'react-i18next';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import i18n from '../../../shared/i18n/index.js';
import { RouteMatrix10x10 } from './RouteMatrix10x10.js';

describe('RouteMatrix10x10', () => {
  it('renders 90 off-diagonal route cells, shows green dot for active opportunities, and fires callbacks', async () => {
    const onToggleRoute = vi.fn();
    const onClearAll = vi.fn();
    const onSelectAll = vi.fn();
    const user = userEvent.setup();

    render(
      <I18nextProvider i18n={i18n}>
        <RouteMatrix10x10
          disabledRoutes={['binance:okx']}
          activeRouteKeys={new Set(['okx:gateio'])}
          onToggleRoute={onToggleRoute}
          onClearAll={onClearAll}
          onSelectAll={onSelectAll}
        />
      </I18nextProvider>,
    );

    const disabledCell = screen.getByTestId('matrix-cell-binance-okx');
    expect(disabledCell).toHaveAttribute('aria-pressed', 'false');

    const enabledCell = screen.getByTestId('matrix-cell-okx-gateio');
    expect(enabledCell).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('matrix-active-okx-gateio')).toBeInTheDocument();

    // Diagonal cell should not exist as a button
    expect(screen.queryByTestId('matrix-cell-binance-binance')).not.toBeInTheDocument();

    await user.click(disabledCell);
    expect(onToggleRoute).toHaveBeenCalledWith('binance:okx');

    await user.click(screen.getByTestId('matrix-clear'));
    expect(onClearAll).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId('matrix-select-all'));
    expect(onSelectAll).toHaveBeenCalledTimes(1);
  });
});
