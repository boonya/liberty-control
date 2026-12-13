import type {Host} from '@/shared/liberty-control-bridge';

export const MULTIPOINT_URI = 'libertycontrol://multipoint';

export function sortMultipointHosts(hosts: readonly Host[]): Host[] {
  return [...hosts].sort(
    (a, b) =>
      Number(!!b.thisPhone) - Number(!!a.thisPhone) ||
      Number(!a.label) - Number(!b.label) ||
      (a.label ?? '').localeCompare(b.label ?? '', undefined, {
        sensitivity: 'base',
        numeric: true,
      }) ||
      a.id.localeCompare(b.id),
  );
}

export function planHostAction(hosts: readonly Host[], target: Host) {
  const active = hosts.filter((host) => host.connected === true);
  if (
    target.thisPhone ||
    target.connected === undefined ||
    hosts.some((host) => host.connected === undefined) ||
    new Set(hosts.map((host) => host.id)).size !== hosts.length ||
    hosts.filter((host) => host.thisPhone).length > 1 ||
    active.length < 1 ||
    active.length > 2
  ) {
    return null;
  }
  if (target.connected) {
    return active.length === 2 ? {connect: false, secondary: undefined} : null;
  }
  if (active.length === 1) return {connect: true, secondary: undefined};
  if (!active.some((host) => host.thisPhone)) return null;
  return {connect: true, secondary: active.find((host) => !host.thisPhone)};
}
