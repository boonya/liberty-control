import type {Host, HostId} from './liberty-control-bridge';
import {planHostAction} from './multipoint-hosts';

const host = (id: string, connected?: boolean, thisPhone = false): Host => ({
  id: id as HostId,
  label: id,
  connected,
  thisPhone,
});

const phone = host('phone', true);
const desktop = host('desktop', true);
const laptop = host('laptop', false);

test('without a protected phone, fills a free slot or disconnects one of two but never evicts or drops the last host', () => {
  expect(planHostAction([phone, laptop], laptop)).toEqual({connect: true});
  expect(planHostAction([phone, laptop], phone)).toBeNull();
  expect(planHostAction([phone, desktop, laptop], desktop)).toEqual({
    connect: false,
  });
  expect(planHostAction([phone, desktop, laptop], laptop)).toBeNull();
});

test('only a connected protected phone allows an automatic swap', () => {
  const pinned = {...phone, thisPhone: true};
  const offline = {...pinned, connected: false};
  expect(planHostAction([pinned, desktop, laptop], laptop)).toEqual({
    connect: true,
    secondary: desktop,
  });
  expect(planHostAction([pinned, desktop], pinned)).toBeNull();
  expect(planHostAction([offline, desktop, laptop], offline)).toBeNull();
  expect(planHostAction([offline, desktop, laptop], laptop)).toEqual({
    connect: true,
  });
  expect(
    planHostAction(
      [offline, desktop, {...laptop, connected: true}, host('another', false)],
      host('another', false),
    ),
  ).toBeNull();
});

test('does not plan writes for unknown, duplicate, or contradictory observations', () => {
  expect(planHostAction([phone, laptop, host('unknown')], laptop)).toBeNull();
  expect(planHostAction([phone, phone, laptop], laptop)).toBeNull();
  expect(
    planHostAction(
      [{...phone, thisPhone: true}, {...desktop, thisPhone: true}, laptop],
      laptop,
    ),
  ).toBeNull();
  expect(planHostAction([laptop], laptop)).toBeNull();
});
