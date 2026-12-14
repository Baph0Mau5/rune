// Desktop has no background location service; a USB GPS on the wardriver is used instead.
export const GPS_SUPPORTED = false;
export const startPhoneGps = async (): Promise<string | null> => 'Phone GPS is only available in the iOS/Android app';
export const stopPhoneGps = async () => {};
export const phoneGpsRunning = async () => false;
