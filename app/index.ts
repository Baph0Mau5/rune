import { registerRootComponent } from 'expo';

import './src/gps'; // defines the background GPS task before anything else runs
import App from './App';

registerRootComponent(App);
