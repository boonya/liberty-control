import type {ErrorCode} from './liberty-control-bridge';

export const errorMessage: Record<ErrorCode, string> = {
  permissionDenied: 'Дозвіл Bluetooth відхилено.',
  permissionBlocked: 'Дозвіл Bluetooth заблоковано.',
  adapterUnavailable: 'Bluetooth недоступний.',
  adapterOff: 'Bluetooth вимкнено.',
  candidateNotFound: 'Навушники більше не знайдено серед сполучених пристроїв.',
  busy: 'Інша операція ще триває.',
  notReady: 'З’єднання для керування ще не готове.',
  timeout: 'Час очікування з’єднання або відповіді минув.',
  cancelled: 'Операцію скасовано.',
  transportLost: 'З’єднання для керування втрачено.',
  transportFailure: 'Не вдалося встановити з’єднання для керування.',
  profileUnverified: 'Профіль A3957 не підтверджено.',
  incompatibleProfile: 'Пристрій не сумісний із профілем A3957.',
  invalidResponse: 'Навушники повернули некоректну відповідь.',
  internal: 'Не вдалося виконати операцію.',
};
