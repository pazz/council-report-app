package io.github.pazz.councilreport;

import android.service.notification.NotificationListenerService;

/**
 * Does nothing itself: Android lets an app see other apps' media sessions (the track Spotify is
 * playing, and whether it is) only when the user has given it notification access, which is granted
 * to a service like this one. The live view reads the sessions (LiveActivity, music row).
 */
public class MediaListener extends NotificationListenerService {}
