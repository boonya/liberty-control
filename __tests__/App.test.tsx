import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import App from '../App';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

afterEach(() => {
  jest.restoreAllMocks();
});

function openPicker() {
  fireEvent.press(screen.getByRole('button', { name: 'Вибрати навушники' }));
}

test('opens the unavailable picker and returns via its Back button', () => {
  render(<App />);
  expect(
    screen.getByRole('header', { name: 'Навушники не підключено' }),
  ).toBeTruthy();

  openPicker();
  expect(screen.getByRole('header', { name: 'Вибір навушників' })).toBeTruthy();
  expect(screen.queryByText('Навушники не підключено')).toBeNull();
  expect(screen.getByText('Керування через Bluetooth поки недоступне.')).toBeTruthy();
  expect(screen.getAllByRole('button')).toHaveLength(1);

  fireEvent.press(screen.getByRole('button', { name: 'Назад' }));
  expect(
    screen.getByRole('header', { name: 'Навушники не підключено' }),
  ).toBeTruthy();
  expect(screen.queryByText('Вибір навушників')).toBeNull();
});

test('consumes Android Back in the picker and removes the handler on return', () => {
  const remove = jest.fn();
  const subscribe = jest
    .spyOn(BackHandler, 'addEventListener')
    .mockReturnValue({ remove });

  render(<App />);
  expect(subscribe).not.toHaveBeenCalled();
  openPicker();
  expect(subscribe).toHaveBeenCalledWith(
    'hardwareBackPress',
    expect.any(Function),
  );

  const [, onBack] = subscribe.mock.calls[0];
  act(() => {
    expect(onBack({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true);
  });
  expect(
    screen.getByRole('header', { name: 'Навушники не підключено' }),
  ).toBeTruthy();
  expect(remove).toHaveBeenCalledTimes(1);
});
