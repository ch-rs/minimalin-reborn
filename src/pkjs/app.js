// DEBUG is set in build_config.js (generated at build time)

function debug() {
  if (!window.DEBUG) return;
  var args = Array.prototype.slice.call(arguments).map(function(arg) {
    return (typeof arg === 'object' && arg !== null) ? JSON.stringify(arg) : arg;
  });
  console.log.apply(console, args);
}

var Config = function(name){
  var load = function(){
    try {
      var config = localStorage.getItem(name);
      if(config !== null){
        return JSON.parse(config);
      }
    }catch(e){}
    return {};
  };
  var store = function(data){
    try{
      localStorage.setItem(name, JSON.stringify(data));
    }catch(e){}
  };
  return {
    load: load,
    store: store
  }
};

var Weather = function (pebble) {
  var BASE_URL = 'https://api.open-meteo.com/v1/forecast';
  var LOCATION_OPTS = {
    'timeout': 5000,
    'maximumAge': 30 * 60 * 1000
  };

  var WeatherVariable = {
    CURRENT_TEMPERATURE: 0,
    APPARENT_TEMPERATURE: 1
  };

  var getWeatherVariable = function () {
    var config = Config('config').load();
    if (typeof config.weather_variable !== 'number') {
      return WeatherVariable.CURRENT_TEMPERATURE;
    }
    if (config.weather_variable < WeatherVariable.CURRENT_TEMPERATURE || config.weather_variable > WeatherVariable.APPARENT_TEMPERATURE) {
      return WeatherVariable.CURRENT_TEMPERATURE;
    }
    return config.weather_variable;
  };

  // Map WMO weather code + is_day to icon charCode for custom font
  var wmoToIcon = function(code, isDay) {
    var char;
    if (code <= 1) char = 'a';                    // Clear / mainly clear
    else if (code === 2) char = 'b';              // Partly cloudy
    else if (code === 3) char = 'd';              // Overcast
    else if (code >= 45 && code <= 48) char = 'i'; // Fog
    else if (code >= 51 && code <= 57) char = 'e'; // Drizzle
    else if (code >= 61 && code <= 67) char = 'f'; // Rain
    else if (code >= 71 && code <= 77) char = 'h'; // Snow
    else if (code >= 80 && code <= 82) char = 'e'; // Rain showers
    else if (code >= 85 && code <= 86) char = 'h'; // Snow showers
    else if (code >= 95) char = 'g';               // Thunderstorm
    else char = 'b';                               // Fallback
    if (!isDay) char = char.toUpperCase();
    return char.charCodeAt(0);
  };

  var buildUrl = function (latitude, longitude, weatherVariable) {
    var url = BASE_URL + '?latitude=' + latitude + '&longitude=' + longitude + '&forecast_days=1&forecast_hours=2&timezone=auto';
    var hourlyVars = ['weather_code', 'is_day'];
    if (weatherVariable === WeatherVariable.APPARENT_TEMPERATURE) {
      hourlyVars.unshift('apparent_temperature');
    } else {
      hourlyVars.unshift('temperature_2m');
    }
    url += '&hourly=' + hourlyVars.join(',');
    return url;
  };

  var weatherCodePriority = function(code) {
    if (code >= 95) return 6; // Thunderstorm
    if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 5; // Rain
    if (code >= 51 && code <= 57) return 4; // Drizzle
    if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return 3; // Snow
    if (code >= 45 && code <= 48) return 2; // Fog
    if (code === 3 || code === 2) return 1; // Clouds
    return 0; // Clear/other
  };

  // Pick icon from the next 2 hours, prioritizing "worse" weather (e.g. rain over clear).
  var pickIconIndex = function(codes) {
    var end = Math.min(2, codes.length);
    var bestIndex = 0;
    var bestPriority = -1;
    for (var i = 0; i < end; i++) {
      var code = Number(codes[i]);
      var priority = weatherCodePriority(code);
      if (priority > bestPriority) {
        bestPriority = priority;
        bestIndex = i;
      }
    }
    return bestIndex;
  };

  var fetchWeather = function (latitude, longitude) {
    var req = new XMLHttpRequest();
    var weatherVariable = getWeatherVariable();
    var url = buildUrl(latitude, longitude, weatherVariable);
    debug('fetchWeather requesting:', url);
    req.open('GET', url, true);
    req.onload = function () {
      debug('fetchWeather onload, readyState:', req.readyState, 'status:', req.status);
      if (req.readyState === 4) {
        if (req.status === 200) {
          var response = JSON.parse(req.responseText);
          var hourly = response.hourly || {};
          var weatherCodes = hourly.weather_code || [];
          var isDayValues = hourly.is_day || [];
          if (weatherCodes.length === 0 || isDayValues.length === 0) {
            Pebble.sendAppMessage({ 'AppKeyWeatherFailed': 1 });
            return;
          }
          var iconIndex = pickIconIndex(weatherCodes);
          var icon = wmoToIcon(Number(weatherCodes[iconIndex]), Number(isDayValues[iconIndex]) === 1);
          var valueIndex = weatherCodes.length > 1 ? 1 : 0;
          var valuePrimary = 0;
          if (weatherVariable === WeatherVariable.APPARENT_TEMPERATURE) {
            var apparent = hourly.apparent_temperature || [];
            if (apparent.length === 0) {
              Pebble.sendAppMessage({ 'AppKeyWeatherFailed': 1 });
              return;
            }
            valuePrimary = Math.round(Number(apparent[valueIndex]));
          } else {
            var temperature = hourly.temperature_2m || [];
            if (temperature.length === 0) {
              Pebble.sendAppMessage({ 'AppKeyWeatherFailed': 1 });
              return;
            }
            valuePrimary = Math.round(Number(temperature[valueIndex]));
          }
          var data = {
            'AppKeyWeatherIcon': icon,
            'AppKeyWeatherTemperature': valuePrimary
          };
          debug('fetchWeather success, sending:', data);
          Pebble.sendAppMessage(data);
        } else {
          debug('fetchWeather error, status:', req.status, 'response:', req.responseText);
          Pebble.sendAppMessage({ 'AppKeyWeatherFailed': 1 });
        }
      }
    };
    req.onerror = function() {
      debug('fetchWeather network error:', req.status, req.statusText);
      Pebble.sendAppMessage({ 'AppKeyWeatherFailed': 1 });
    };
    req.send(null);
  };

  var locationSuccess = function(pos) {
    debug('locationSuccess:', pos.coords.latitude, pos.coords.longitude);
    fetchWeather(pos.coords.latitude, pos.coords.longitude);
  };

  var locationError = function(err) {
    debug('locationError:', err.code, err.message);
    pebble.sendAppMessage({
      'AppKeyWeatherFailed': 0
    });
  };

  pebble.addEventListener('appmessage', function (e) {
    var dict = e.payload;
    debug('appmessage:', dict);
    if(dict['AppKeyWeatherRequest']) {
      debug('Weather request received, requesting geolocation...');
      window.navigator.geolocation.getCurrentPosition(locationSuccess, locationError, LOCATION_OPTS);
    }
  });
}(Pebble);


Pebble.addEventListener('ready', function (e) {
  debug('JS ready');
  var data = { 'AppKeyJsReady': 1 };
  Pebble.sendAppMessage(data);
});


Pebble.addEventListener('showConfiguration', function() {
  var URL = 'http://192.168.0.211:8080';
  var config = Config('config');
  var params = config.load();
  params.platform = Pebble.getActiveWatchInfo().platform;
  var query = '?config=' + encodeURIComponent(JSON.stringify(params));
  Pebble.openURL(URL + query);
});

Pebble.addEventListener('webviewclosed', function(e) {
  if(e.response){
    var config = Config('config');
    var configData = JSON.parse(decodeURIComponent(e.response));
    config.store(configData);
    var mapping = {
      minute_hand_color: 'AppKeyMinuteHandColor',
      hour_hand_color: 'AppKeyHourHandColor',
      background_color: 'AppKeyBackgroundColor',
      time_color: 'AppKeyTimeColor',
      info_color: 'AppKeyInfoColor',
      date_displayed: 'AppKeyDateDisplayed',
      health_enabled: 'AppKeyHealthEnabled',
      weather_enabled: 'AppKeyWeatherEnabled',
      bluetooth_icon: 'AppKeyBluetoothIcon',
      battery_displayed_at: 'AppKeyBatteryDisplayedAt',
      temperature_unit: 'AppKeyTemperatureUnit',
      weather_variable: 'AppKeyWeatherVariable',
      refresh_rate: 'AppKeyRefreshRate',
      rainbow_mode: 'AppKeyRainbowMode',
      vibrate_on_the_hour: 'AppKeyVibrateOnTheHour',
      military_time: 'AppKeyMilitaryTime'
    };
    var dict = { AppKeyConfig: 1 };
    for(var key in mapping){
      if (mapping.hasOwnProperty(key)) {
        dict[mapping[key]] = configData[key];
      }
    }
    dict['AppKeyConfig'] = 1;
    Pebble.sendAppMessage(dict, function() {}, function() {});
  }
});
