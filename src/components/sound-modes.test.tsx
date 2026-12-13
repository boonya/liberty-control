import React from 'react';
import {View} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import type {
  CandidateId,
  LibertyControlBridge,
  Snapshot,
} from '@/shared/liberty-control-bridge';
import {SoundModes} from './sound-modes';

const snapshot: Snapshot = {
  ownerEpoch: 'owner-a',
  generation: 1,
  revision: 1,
  bluetooth: {permission: 'granted', adapter: 'on'},
  channel: {
    phase: 'readOnlyObserved',
    candidateId: 'earbuds' as CandidateId,
    error: null,
  },
  profile: null,
  battery: null,
  ambient: {value: 'normal', observedAtMs: 1},
  multipoint: {
    capability: 'unknown',
    enabled: null,
    hostsCapability: 'unknown',
    hosts: null,
  },
};
type Outcome = Awaited<
  ReturnType<NonNullable<LibertyControlBridge['tryAmbient']>>
>;
function deferredOutcome() {
  let resolve!: (outcome: Outcome) => void;
  const promise = new Promise<Outcome>((done) => {
    resolve = done;
  });
  return {promise, resolve};
}
const modeButton = (name: string) => screen.getByRole('button', {name});

test('shows widget-order icons and commits selected state only after observation', async () => {
  const attempt = deferredOutcome();
  const run = jest.fn(() => attempt.promise);
  const {rerender} = render(
    <SoundModes snapshot={snapshot} run={run} disabled={false} />,
  );
  expect(
    screen
      .getAllByRole('button')
      .map((button) => button.props.accessibilityLabel),
  ).toEqual(['Шумозаглушення', 'Звичайний', 'Прозорість']);
  expect(modeButton('Звичайний')).toBeSelected();
  expect(modeButton('Звичайний')).toBeDisabled();
  fireEvent.press(modeButton('Звичайний'));
  expect(run).not.toHaveBeenCalled();
  fireEvent.press(modeButton('Шумозаглушення'));
  fireEvent.press(modeButton('Прозорість'));
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith('anc', 'owner-a', 1);
  expect(modeButton('Звичайний')).toBeSelected();
  expect(modeButton('Прозорість')).toBeDisabled();
  await act(async () => attempt.resolve('sent'));
  rerender(
    <SoundModes
      snapshot={{...snapshot, awaitingMode: 'anc'}}
      run={run}
      disabled={false}
    />,
  );
  expect(modeButton('Прозорість')).toBeDisabled();
  expect(modeButton('Шумозаглушення')).not.toBeSelected();
  rerender(
    <SoundModes
      snapshot={{...snapshot, ambient: {value: 'anc', observedAtMs: 2}}}
      run={run}
      disabled={false}
    />,
  );
  expect(modeButton('Шумозаглушення')).toBeSelected();
});

test('refreshes stale state once without retrying and ignores a retired session', async () => {
  const first = deferredOutcome();
  const retired = deferredOutcome();
  const run = jest
    .fn(() => first.promise)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(retired.promise);
  const refresh = jest.fn(async () => true);
  const tree = (state: Snapshot) => (
    <View>
      <SoundModes
        key={state.generation}
        snapshot={state}
        run={run}
        refresh={refresh}
        disabled={false}
      />
    </View>
  );
  const {rerender} = render(tree(snapshot));
  fireEvent.press(modeButton('Шумозаглушення'));
  await act(async () => first.resolve('stale'));
  expect(run).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledWith('owner-a', 1);
  expect(
    screen.getByText('Стан застарів. Натисніть режим ще раз.'),
  ).toBeTruthy();
  fireEvent.press(modeButton('Шумозаглушення'));
  rerender(tree({...snapshot, generation: 2}));
  await act(async () => retired.resolve('stale'));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByText('Стан застарів. Натисніть режим ще раз.'),
  ).toBeNull();
});
