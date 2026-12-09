Pod::Spec.new do |s|
  s.name = 'ApimesAppAttestation'
  s.version = '0.0.1'
  s.summary = 'App Attest for APIMes Studio'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'APIMes'
  s.homepage = 'https://www.apimes.com'
  s.source = { :git => 'https://github.com/wtj-0527/apimes-studio.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'DeviceCheck', 'CryptoKit'
  s.source_files = '**/*.swift'
end
