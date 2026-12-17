import { describe, expect, it } from 'vitest';
import { pickActivationPlace, type PlaceFacts } from '../activationHint';

const none: PlaceFacts = { canActivateHere: false, installedApp: false, androidBrowser: false, iosBrowser: false };

describe('where am I? (activation message)', () => {
  it('the Android app can activate', () => {
    expect(pickActivationPlace({ ...none, canActivateHere: true, installedApp: true })).toBe('app');
  });
  it('an Android phone browser is told to download the app', () => {
    expect(pickActivationPlace({ ...none, androidBrowser: true })).toBe('android_browser');
  });
  it('an iPhone / iPad browser is told the app does not exist yet', () => {
    expect(pickActivationPlace({ ...none, iosBrowser: true })).toBe('iphone_browser');
  });
  it('a computer browser is told to link from the phone', () => {
    expect(pickActivationPlace(none)).toBe('desktop_browser');
  });
  it('an installed app that cannot activate (desktop app, future iPhone app) is not offered a download', () => {
    expect(pickActivationPlace({ ...none, installedApp: true })).toBe('installed_other');
    expect(pickActivationPlace({ ...none, installedApp: true, iosBrowser: true })).toBe('installed_other');
  });
  it('iPhone wins over Android if both look true (iPad desktop mode)', () => {
    expect(pickActivationPlace({ ...none, iosBrowser: true, androidBrowser: true })).toBe('iphone_browser');
  });
});
