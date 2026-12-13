import React, {useEffect, useRef, useState} from 'react';
import {
  BackHandler,
  Linking,
  ScrollView,
  StatusBar,
  StyleSheet,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {Headphones} from '@/screens/headphones';
import {HeadphonesList} from '@/screens/headphones-list';
import {Multipoint} from '@/screens/multipoint';
import type {
  Candidate,
  LibertyControlUiPort,
} from '@/shared/liberty-control-bridge';
import {MULTIPOINT_URI} from '@/shared/multipoint-hosts';
import {nativeLibertyControlPort} from '@/shared/native-liberty-control';
import {isReady, useLibertyControl} from '@/shared/use-liberty-control';

type Destination = 'headphones' | 'list' | 'multipoint';

function Navigation({port}: {port?: LibertyControlUiPort}) {
  const [destination, setDestination] = useState<Destination>('headphones');
  const [initialLinkPending, setInitialLinkPending] = useState(false);
  const listForConnection = useRef<string | null>(null);
  const [selection, setSelection] = useState<{
    candidate: Candidate;
    epoch: string;
    port: LibertyControlUiPort;
  } | null>(null);
  // Keep the bonded-device list current so it can also resolve the active name.
  const consumer = useLibertyControl(port, true);
  const {snapshot, list, pending, uiError} = consumer.state;
  const readOnly =
    snapshot?.channel.phase === 'readOnlyObserved' &&
    snapshot.channel.candidateId !== null &&
    snapshot.channel.error === null &&
    snapshot.bluetooth.permission === 'granted' &&
    snapshot.bluetooth.adapter === 'on';
  const connected = !!snapshot && (readOnly || isReady(snapshot));
  const requestHosts = port?.bridge.refreshHosts;
  const canMultipoint =
    readOnly &&
    !!requestHosts &&
    snapshot.multipoint.hostsCapability !== 'unsupported';
  const canOpenLink = useRef(canMultipoint);
  canOpenLink.current = canMultipoint;

  const connectionKey =
    connected && snapshot
      ? `${snapshot.ownerEpoch}:${snapshot.generation}:${snapshot.channel.candidateId}`
      : null;
  const listForActiveConnection = connectionKey === listForConnection.current;
  const invalidDestination =
    (destination === 'multipoint' && !canMultipoint) ||
    (destination === 'list' && !listForActiveConnection);
  const screen = !connected
    ? 'list'
    : invalidDestination
      ? 'headphones'
      : destination;
  useEffect(() => {
    if (!connected || invalidDestination) setDestination('headphones');
  }, [connected, invalidDestination]);

  useEffect(() => {
    if (!connected || screen === 'headphones') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setDestination('headphones');
      return true;
    });
    return () => back.remove();
  }, [connected, screen]);

  useEffect(() => {
    let mounted = true;
    let receivedLink = false;
    const subscription = Linking.addEventListener('url', ({url}) => {
      if (url !== MULTIPOINT_URI) return;
      receivedLink = true;
      setInitialLinkPending(false);
      if (canOpenLink.current) setDestination('multipoint');
    });
    Linking.getInitialURL().then(
      (url) => {
        if (mounted && !receivedLink && url === MULTIPOINT_URI)
          setInitialLinkPending(true);
      },
      () => {},
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!initialLinkPending || (!snapshot && port && uiError !== 'snapshot'))
      return;
    setInitialLinkPending(false);
    if (canMultipoint) setDestination('multipoint');
  }, [initialLinkPending, snapshot, port, uiError, canMultipoint]);

  const storedSelection =
    selection?.port === port && selection?.epoch === snapshot?.ownerEpoch
      ? selection?.candidate
      : undefined;
  const chosenDevice =
    storedSelection ?? (list.kind === 'loaded' ? list.preferred : null);
  const activeId = snapshot?.channel.candidateId;
  const activeName =
    (list.kind === 'loaded'
      ? list.candidates.find(({id}) => id === activeId)?.label
      : undefined) ??
    (chosenDevice?.id === activeId ? chosenDevice?.label : undefined) ??
    'Liberty 5';
  const goToHeadphones = () => setDestination('headphones');

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        key={screen}
        contentContainerStyle={[
          styles.content,
          screen !== 'multipoint' && styles.spaced,
        ]}
      >
        {screen === 'multipoint' && snapshot && requestHosts ? (
          <Multipoint
            snapshot={snapshot}
            request={requestHosts}
            manage={port?.bridge.setHostConnection}
            mark={port?.bridge.markThisPhone}
            onBack={goToHeadphones}
          />
        ) : screen === 'headphones' && snapshot ? (
          <Headphones
            name={activeName}
            snapshot={snapshot}
            modeBridge={readOnly ? port?.bridge : undefined}
            busy={pending !== null}
            multipointAvailable={canMultipoint}
            onList={() => {
              listForConnection.current = connectionKey;
              setDestination('list');
            }}
            onMultipoint={() => {
              if (canMultipoint) setDestination('multipoint');
            }}
          />
        ) : (
          <HeadphonesList
            consumer={consumer}
            port={port}
            selected={chosenDevice}
            onSelect={(candidate) => {
              if (port && snapshot)
                setSelection({port, epoch: snapshot.ownerEpoch, candidate});
            }}
            onBack={connected ? goToHeadphones : undefined}
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

export default function App({
  port = nativeLibertyControlPort,
}: {
  port?: LibertyControlUiPort;
}) {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <Navigation port={port} />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {flex: 1, backgroundColor: '#f8fafc'},
  content: {padding: 24},
  spaced: {gap: 16},
});
