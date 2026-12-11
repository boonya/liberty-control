/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import { registerWidgetTaskHandler } from 'react-native-android-widget';
import { libertyWidgetTask } from './LibertyWidget';
import { name as appName } from './app.json';

registerWidgetTaskHandler(libertyWidgetTask);
AppRegistry.registerComponent(appName, () => App);
