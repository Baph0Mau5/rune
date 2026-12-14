// Phone GPS -> wardriver, including while the app is backgrounded / screen off.
// The task must be defined at module load, so index.ts imports this file first.
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { post } from './api';

export const GPS_TASK = 'sigil-phone-gps';
export const GPS_SUPPORTED = true;

type TaskData = { locations?: Location.LocationObject[] };

TaskManager.defineTask<TaskData>(GPS_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const p = data.locations[data.locations.length - 1].coords;
  try {
    await post('/api/gps', { lat: p.latitude, lon: p.longitude, alt: p.altitude, speed: p.speed });
  } catch {
    // Out of range of the wardriver's Wi-Fi; the next fix will retry.
  }
});

export async function startPhoneGps(): Promise<string | null> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return 'Location permission denied';
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') return 'Background location denied: choose "Allow all the time" / "Always" so GPS keeps flowing with the screen off';
  await Location.startLocationUpdatesAsync(GPS_TASK, {
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: 1000,
    distanceInterval: 0,
    activityType: Location.ActivityType.AutomotiveNavigation,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'SIGIL',
      notificationBody: 'Sending GPS to the wardriver',
      killServiceOnDestroy: false,
    },
  });
  return null;
}

export async function stopPhoneGps() {
  if (await Location.hasStartedLocationUpdatesAsync(GPS_TASK)) {
    await Location.stopLocationUpdatesAsync(GPS_TASK);
  }
}

export const phoneGpsRunning = () => Location.hasStartedLocationUpdatesAsync(GPS_TASK);
