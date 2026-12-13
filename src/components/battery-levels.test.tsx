import React from 'react';
import {render, screen} from '@testing-library/react-native';
import {BatteryLevels} from './battery-levels';

test('labels each battery accessibly and handles approximate, zero, and unknown charge', () => {
  const {rerender} = render(
    <BatteryLevels
      levels={{
        left: {scale: 'steps', value: 2, max: 3},
        right: {scale: 'percent', value: 0},
        case: {scale: 'steps', value: 1, max: 0},
      }}
    />,
  );
  expect(screen.getByText('L')).toBeTruthy();
  expect(screen.getByText('R')).toBeTruthy();
  expect(screen.getByText('≈67%')).toBeTruthy();
  expect(screen.getByLabelText('Лівий навушник: приблизно 67%')).toBeTruthy();
  expect(screen.getByLabelText('Правий навушник: 0%')).toBeTruthy();
  expect(screen.getByLabelText('Кейс: заряд невідомий')).toBeTruthy();
  expect(screen.getByText('—')).toBeTruthy();
  rerender(
    <BatteryLevels
      levels={{left: null, right: null, case: {scale: 'percent', value: 120}}}
    />,
  );
  expect(screen.getByLabelText('Кейс: 100%')).toBeTruthy();
});
