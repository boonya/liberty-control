import React from 'react';
import {BackHandler} from 'react-native';
import {fireEvent, render, screen} from '@testing-library/react-native';
import App from '@/app';
import {appVersion} from '@/shared/app-info';
import {iconLicenses, license} from '@/shared/license';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

afterEach(() => {
  jest.restoreAllMocks();
});

test('starts on the known list offline, with add and about available', () => {
  const subscribe = jest.spyOn(BackHandler, 'addEventListener');
  render(<App />);
  expect(screen.getByRole('header', {name: 'Liberty Control'})).toBeTruthy();
  expect(screen.queryByRole('button', {name: 'Назад'})).toBeNull();
  expect(subscribe).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole('button', {name: 'Додати навушники'}));
  expect(
    screen.getByText('Керування через Bluetooth поки недоступне.'),
  ).toBeTruthy();
  fireEvent.press(screen.getByRole('button', {name: 'Назад'}));
  fireEvent.press(screen.getByRole('button', {name: 'Інформація'}));
  expect(screen.getByRole('header', {name: 'Інформація'})).toBeTruthy();
  expect(
    screen.getByRole('image', {name: 'Логотип Liberty Control'}),
  ).toBeTruthy();
  expect(screen.getByText(`Версія ${appVersion}`)).toBeTruthy();
  expect(screen.getByText(license.trimEnd())).toBeTruthy();
  expect(screen.queryByText(iconLicenses)).toBeNull();
  fireEvent.press(screen.getByRole('button', {name: 'Ліцензії іконок'}));
  expect(screen.getByText(iconLicenses)).toBeTruthy();
  expect(screen.queryByText(/OpenSCQ30/)).toBeNull();
  fireEvent.press(screen.getByRole('button', {name: 'Назад'}));
  expect(screen.getByRole('header', {name: 'Liberty Control'})).toBeTruthy();
});
