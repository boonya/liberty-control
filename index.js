/**
 * @format
 */

import {AppRegistry} from 'react-native';
import App from './src/app';
import {registerWidgetTaskHandler} from 'react-native-android-widget';
import {libertyWidgetTask} from './src/liberty-widget';
import {name as appName} from './app.json';

registerWidgetTaskHandler(libertyWidgetTask);
AppRegistry.registerComponent(appName, () => App);
