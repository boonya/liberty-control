import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Alert,
  BackHandler,
  Linking,
  ScrollView,
  StatusBar,
  StyleSheet,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {About} from '@/screens/about';
import {AddHeadphones} from '@/screens/add-headphones';
import {Headphones} from '@/screens/headphones';
import {HeadphonesList} from '@/screens/headphones-list';
import {Multipoint} from '@/screens/multipoint';
import {errorMessage} from '@/shared/control-errors';
import type {
  Candidate,
  LibertyControlUiPort,
} from '@/shared/liberty-control-bridge';
import {nativeLibertyControlPort} from '@/shared/native-liberty-control';
import {HEADPHONES_URI, MULTIPOINT_URI} from '@/shared/routes';
import {
  isReadOnly,
  isReady,
  useLibertyControl,
} from '@/shared/use-liberty-control';

type Destination = 'headphones' | 'list' | 'multipoint' | 'add' | 'about';
type WidgetDestination = 'headphones' | 'multipoint';
function widgetDestination(url: string | null): WidgetDestination | null {
  return url === HEADPHONES_URI
    ? 'headphones'
    : url === MULTIPOINT_URI
      ? 'multipoint'
      : null;
}

function Navigation({port}: {port?: LibertyControlUiPort}) {
  const [destination, setDestination] = useState<Destination>('headphones');
  const [initialLink, setInitialLink] = useState<WidgetDestination | null>(
    null,
  );
  const [openingName, setOpeningName] = useState('');
  const [failure, setFailure] = useState(false);
  const lastDevice = useRef<{
    device: Candidate;
    owner: string;
    port?: LibertyControlUiPort;
  } | null>(null);
  const navigationToken = useRef(0);
  const dialogOpen = useRef(false);
  const opening = useRef(false);
  const mounted = useRef(false);
  const currentPort = useRef(port);
  currentPort.current = port;
  const consumer = useLibertyControl(port, true);
  const {snapshot, list, pending, uiError, accessBusy, commandError} =
    consumer.state;
  const readOnly = isReadOnly(snapshot);
  const connected = !!snapshot && (readOnly || isReady(snapshot));
  const requestHosts = port?.bridge.refreshHosts;
  const canMultipoint =
    !!snapshot &&
    readOnly &&
    !!requestHosts &&
    snapshot.multipoint.hostsCapability !== 'unsupported';
  const canOpenLink = useRef(canMultipoint);
  canOpenLink.current = canMultipoint;

  const screen =
    (destination === 'multipoint' && !canMultipoint) ||
    destination === 'headphones'
      ? connected
        ? 'headphones'
        : 'list'
      : destination;
  const navigate = useCallback((next: Destination) => {
    navigationToken.current++;
    setInitialLink(null);
    setFailure(false);
    setDestination(next);
  }, []);
  useEffect(() => {
    if (destination === 'multipoint' && !canMultipoint) navigate('headphones');
  }, [destination, canMultipoint, navigate]);

  const backTarget =
    screen === 'add' || screen === 'about'
      ? 'list'
      : screen === 'multipoint' || (screen === 'list' && connected)
        ? 'headphones'
        : null;
  useEffect(() => {
    if (!backTarget) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!opening.current) navigate(backTarget);
      return true;
    });
    return () => back.remove();
  }, [backTarget, navigate]);

  useEffect(() => {
    mounted.current = true;
    let listening = true;
    let receivedLink = false;
    const launchToken = navigationToken.current;
    const subscription = Linking.addEventListener('url', ({url}) => {
      const target = widgetDestination(url);
      if (!target) return;
      receivedLink = true;
      setInitialLink(null);
      if (target === 'headphones' || canOpenLink.current) navigate(target);
    });
    Linking.getInitialURL().then(
      (url) => {
        if (
          listening &&
          !receivedLink &&
          navigationToken.current === launchToken
        )
          setInitialLink(widgetDestination(url));
      },
      () => {},
    );
    return () => {
      listening = false;
      mounted.current = false;
      subscription.remove();
    };
  }, [navigate]);

  useEffect(() => {
    if (!initialLink || (!snapshot && port && uiError !== 'snapshot')) return;
    setInitialLink(null);
    if (initialLink === 'headphones' || canMultipoint) navigate(initialLink);
  }, [initialLink, snapshot, port, uiError, canMultipoint, navigate]);

  const activeId = connected ? snapshot?.channel.candidateId : null;
  const active =
    list.kind === 'loaded'
      ? list.candidates.find(({id}) => id === activeId)
      : undefined;
  const last = lastDevice.current;
  const activeName =
    active?.label ??
    (last &&
    last.port === port &&
    last.owner === snapshot?.ownerEpoch &&
    last.device.id === activeId
      ? last.device.label
      : 'Liberty 5');
  const known = list.kind === 'loaded' ? list.history : [];
  const disabled = !!openingName || pending !== null || accessBusy;

  function confirm(title: string, detail: string, action: () => void) {
    if (dialogOpen.current) return;
    dialogOpen.current = true;
    const token = navigationToken.current;
    Alert.alert(
      title,
      detail,
      [
        {
          text: 'Скасувати',
          style: 'cancel',
          onPress: () => {
            dialogOpen.current = false;
          },
        },
        {
          text: 'ОК',
          onPress: () => {
            dialogOpen.current = false;
            if (
              mounted.current &&
              token === navigationToken.current &&
              currentPort.current === port
            )
              action();
          },
        },
      ],
      {cancelable: false},
    );
  }

  function open(device: Candidate) {
    if (!snapshot || disabled || opening.current || dialogOpen.current) return;
    if (device.id === activeId) {
      navigate('headphones');
      return;
    }
    const expected = snapshot;
    const run = async () => {
      if (opening.current) return;
      opening.current = true;
      setOpeningName(device.label);
      setFailure(false);
      const token = navigationToken.current;
      try {
        const success = await consumer.openDevice(device.id, expected);
        if (
          !mounted.current ||
          token !== navigationToken.current ||
          currentPort.current !== port
        )
          return;
        if (success) {
          lastDevice.current = {device, owner: expected.ownerEpoch, port};
          navigate('headphones');
        } else setFailure(true);
      } finally {
        opening.current = false;
        if (mounted.current) setOpeningName('');
      }
    };
    if (activeId)
      confirm(
        'Замінити навушники?',
        `Закрити сесію керування «${activeName}» і підключити «${device.label}»? Пари Android не видаляються.`,
        run,
      );
    else run();
  }

  function disconnect(device: Candidate) {
    if (disabled || device.id !== activeId || !snapshot) return;
    confirm(
      'Відключити керування?',
      `Закрити сесію керування «${device.label}»? Пара Android не видаляється.`,
      () => {
        consumer.disconnect(snapshot);
      },
    );
  }

  const failureMessage = commandError ?? snapshot?.channel.error;
  const status = openingName
    ? `Підключення… ${openingName}`
    : failureMessage
      ? errorMessage[failureMessage.code]
      : failure
        ? 'Не вдалося підключити вибраний пристрій. Перевірте список і спробуйте ще раз.'
        : undefined;
  const goToHeadphones = () => navigate('headphones');
  const goToList = () => navigate('list');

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
            busy={disabled}
            multipointAvailable={canMultipoint}
            onList={goToList}
            onMultipoint={() => {
              if (canMultipoint) navigate('multipoint');
            }}
          />
        ) : screen === 'add' ? (
          <AddHeadphones
            consumer={consumer}
            available={!!port}
            disabled={disabled}
            status={status}
            onDevice={open}
            onBack={() => {
              if (!opening.current) goToList();
            }}
          />
        ) : screen === 'about' ? (
          <About onBack={goToList} />
        ) : (
          <HeadphonesList
            devices={known}
            activeId={activeId}
            disabled={disabled}
            status={
              status ??
              (list.kind === 'loading' ? 'Завантажуємо навушники…' : undefined)
            }
            onDevice={open}
            onDisconnect={disconnect}
            onAdd={() => navigate('add')}
            onAbout={() => navigate('about')}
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
