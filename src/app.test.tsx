import React from 'react';
import {BackHandler} from 'react-native';
import {render, screen} from '@testing-library/react-native';
import App from '@/app';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

afterEach(() => {
  jest.restoreAllMocks();
});

test('starts on the headphones list without a Back action when Bluetooth is unavailable', () => {
  const subscribe = jest.spyOn(BackHandler, 'addEventListener');
  render(<App />);
  expect(screen.getByRole('header', {name: 'Вибір навушників'})).toBeTruthy();
  expect(
    screen.getByText('Керування через Bluetooth поки недоступне.'),
  ).toBeTruthy();
  expect(screen.queryByRole('button', {name: 'Назад'})).toBeNull();
  expect(subscribe).not.toHaveBeenCalled();
});
