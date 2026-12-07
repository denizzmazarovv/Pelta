import { useEffect } from 'react';
import { useConsent } from '../context/ConsentContext';
import { usePath } from '../lib/router';
import { gaPageView, loadGa4 } from '../lib/analytics';
import { loadMetrika, metrikaHit } from '../lib/metrika';
import { liveTrackView, startLiveTracker, stopLiveTracker } from '../lib/liveTracker';

/**
 * Аналитика — только после согласия на необязательные cookies («Разрешить все»):
 * Google Analytics 4, Яндекс Метрика и свой мониторинг «Пользователи онлайн».
 * Отозвал согласие — свой мониторинг сразу останавливается (GA4 и Метрика перестанут
 * загружаться со следующего открытия сайта).
 */
export function Analytics() {
  const { consent } = useConsent();
  const path = usePath();
  const allowed = !!consent?.optional;

  useEffect(() => {
    if (!allowed) {
      stopLiveTracker();
      return;
    }
    loadGa4();
    loadMetrika();
    startLiveTracker(window.location.pathname);
  }, [allowed]);

  useEffect(() => {
    if (!allowed) return;
    gaPageView(path);
    metrikaHit(path);
    liveTrackView(path);
  }, [allowed, path]);

  return null;
}
