/** Russian (default locale). Keys grow with each ported page — keep en.ts in sync. */
export default {
  app: { name: "FinanceFury" },
  tabs: {
    capital: "Капитал",
    portfolio: "Портфель",
    operations: "Операции",
    settings: "Настройки",
  },
  boot: {
    starting: "Запуск…",
    restoring: "Восстановление данных из Drive…",
    evictRestore: "Локальное хранилище было очищено — восстановление из Drive…",
    firstSnapshot: "Шифрование и загрузка первого снимка…",
    signInHint:
      "Войдите через Google, чтобы подключить зашифрованный резерв в Drive. Данные шифруются в браузере до отправки с устройства.",
    signInButton: "Войти через Google",
    signInFailed: "Вход через Google не завершился. Попробуйте ещё раз.",
    sessionExpired: "Сессия Google истекла. Войдите снова, чтобы подключить Drive.",
    driveUnreachableEmpty:
      "Drive недоступен и локальных данных нет. Проверьте подключение и повторите попытку.",
    unexpectedError: "Непредвиденная ошибка при проверке Drive: {message}",
    setupFailed: "Ошибка настройки: {message}",
    keyRequiredTitle: "Требуется ключ восстановления",
    keyRequiredMessage:
      "Последний снимок зашифрован другим ключом. Восстановитесь из более старого снимка или импортируйте ключ восстановления, сохранённый при первом резервном копировании.",
    keyInputLabel: "Ключ восстановления (base64)",
    keyImportButton: "Импортировать ключ и восстановить",
    keyNoMatch: "Этот ключ тоже не подходит к снимку. Проверьте ключ и повторите попытку.",
    restoreFailed: "Ошибка восстановления: {message}",
  },
  cachedMode:
    "Нет подключения к Drive — работаем из локального кэша. Резервное копирование возобновится автоматически, как только Drive станет доступен.",
  common: {
    retry: "Повторить",
    cancel: "Отмена",
    save: "Сохранить",
    delete: "Удалить",
    close: "Закрыть",
    back: "Назад",
  },
  notFound: {
    title: "Страница не найдена",
    back: "На главную",
  },
};