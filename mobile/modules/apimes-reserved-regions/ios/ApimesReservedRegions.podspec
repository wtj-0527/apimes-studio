Pod::Spec.new do |s|
  s.name = 'ApimesReservedRegions'
  s.version = '0.0.1'
  s.summary = 'Reports the window regions a fold or camera reserves on iPhone Duo'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'APIMes'
  s.homepage = 'https://www.apimes.com'
  s.source = { :git => 'https://github.com/wtj-0527/apimes-studio.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
