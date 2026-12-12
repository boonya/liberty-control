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
    active.length > 2 ||
    active.filter((host) => host.thisPhone).length !== 1
  ) {
    return null;
  }
  const connect = !target.connected;
  const secondary = connect
    ? active.find((host) => !host.thisPhone)
    : undefined;
  return {connect, secondary};
}
