import { describe, expect, it } from 'vitest';
import { FailoverStateMachine } from './failover-state-machine.js';

describe('FailoverStateMachine', () => {
  it('stays ws_direct and healthy while WS ticks arrive within 15s', () => {
    const sm = new FailoverStateMachine(1_000);
    sm.onWsTick(5_000);
    const eval1 = sm.evaluate(19_000);

    expect(eval1.activeSource).toBe('ws_direct');
    expect(eval1.status).toBe('healthy');
    expect(eval1.stalenessSeconds).toBe(14);
  });

  it('transitions to ccxt_rest_fallback (degraded) when WS is stale > 15s', () => {
    const sm = new FailoverStateMachine(0);
    sm.onWsTick(1_000);

    const eval1 = sm.evaluate(16_001);
    expect(eval1.activeSource).toBe('ccxt_rest_fallback');
    expect(eval1.status).toBe('degraded');
  });

  it('stays degraded while CCXT REST ticks arrive even past 30s without WS', () => {
    const sm = new FailoverStateMachine(0);
    sm.onWsTick(1_000);
    sm.evaluate(17_000);

    sm.onRestTick('ccxt_rest_fallback', 20_000);
    sm.onRestTick('ccxt_rest_fallback', 35_000);

    const eval2 = sm.evaluate(38_000);
    expect(eval2.activeSource).toBe('ccxt_rest_fallback');
    expect(eval2.status).toBe('degraded');
  });

  it('escalates to direct_rest_fallback after consecutive CCXT failures', () => {
    const sm = new FailoverStateMachine(0, { ccxtConsecutiveFailuresThreshold: 2 });
    sm.evaluate(16_000);
    expect(sm.getActiveSource()).toBe('ccxt_rest_fallback');

    sm.onCcxtFailure();
    expect(sm.getActiveSource()).toBe('ccxt_rest_fallback');

    sm.onCcxtFailure();
    expect(sm.getActiveSource()).toBe('direct_rest_fallback');
  });

  it('marks exchange as down when no layer delivers ticks for > 30s', () => {
    const sm = new FailoverStateMachine(0);
    sm.onWsTick(1_000);

    const evalDown = sm.evaluate(32_000);
    expect(evalDown.activeSource).toBe('ccxt_rest_fallback');
    expect(evalDown.status).toBe('down');
  });

  it('recovers to ws_direct after 10s of stable WS ticks and resets on disconnect', () => {
    const sm = new FailoverStateMachine(0);
    sm.evaluate(16_000);
    expect(sm.getActiveSource()).toBe('ccxt_rest_fallback');

    // WS reconnects at t=20s
    sm.onWsTick(20_000);
    expect(sm.evaluate(25_000).activeSource).toBe('ccxt_rest_fallback');

    // Disconnect resets stability timer
    sm.onWsDisconnected();
    sm.onWsTick(26_000);
    expect(sm.evaluate(31_000).activeSource).toBe('ccxt_rest_fallback');

    // Continuous ticks through t=36s (>= 10s since t=26s)
    sm.onWsTick(36_000);
    const recovered = sm.evaluate(36_500);
    expect(recovered.activeSource).toBe('ws_direct');
    expect(recovered.status).toBe('healthy');
  });

  it('resets wsStableSinceMs when gap between consecutive WS ticks exceeds staleAfterMs without disconnect', () => {
    const sm = new FailoverStateMachine(0);
    sm.evaluate(16_000);
    expect(sm.getActiveSource()).toBe('ccxt_rest_fallback');

    // First WS tick at t=20s starts stability window
    sm.onWsTick(20_000);
    expect(sm.evaluate(25_000).activeSource).toBe('ccxt_rest_fallback');

    // Next WS tick arrives after 16s (> 15s staleAfterMs) with no disconnect event
    sm.onWsTick(36_000);
    expect(sm.evaluate(36_500).activeSource).toBe('ccxt_rest_fallback');

    // Only recovers once a fresh 10s stability window completes from t=36s
    sm.onWsTick(46_000);
    const recovered = sm.evaluate(46_500);
    expect(recovered.activeSource).toBe('ws_direct');
    expect(recovered.status).toBe('healthy');
  });
});
