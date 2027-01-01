#include <napi.h>
#include <windows.h>

#include <powrprof.h>
#include <mmdeviceapi.h>
#include <endpointvolume.h>
#include <wrl/client.h>

#include <cstdint>
#include <string>

namespace {

struct Apartment {
  HRESULT result = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  ~Apartment() { if (SUCCEEDED(result)) CoUninitialize(); }
};

Napi::Value OutputVolume(const Napi::CallbackInfo& info) {
  using Microsoft::WRL::ComPtr;
  auto env = info.Env();
  Apartment apartment;
  if (FAILED(apartment.result) && apartment.result != RPC_E_CHANGED_MODE) return env.Null();
  ComPtr<IMMDeviceEnumerator> devices;
  ComPtr<IMMDevice> endpoint;
  ComPtr<IAudioEndpointVolume> volume;
  if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                              IID_PPV_ARGS(devices.GetAddressOf()))) ||
      FAILED(devices->GetDefaultAudioEndpoint(eRender, eMultimedia, &endpoint)) ||
      FAILED(endpoint->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr,
                                reinterpret_cast<void**>(volume.GetAddressOf())))) return env.Null();
  if (info[0].IsNumber()) {
    int level = info[0].As<Napi::Number>().Int32Value();
    if (level < 0 || level > 100 ||
        FAILED(volume->SetMasterVolumeLevelScalar(level / 100.0f, nullptr))) return env.Null();
  }
  if (info[1].IsBoolean() &&
      FAILED(volume->SetMute(info[1].As<Napi::Boolean>().Value(), nullptr))) return env.Null();
  float level;
  BOOL muted;
  if (FAILED(volume->GetMasterVolumeLevelScalar(&level)) ||
      FAILED(volume->GetMute(&muted))) return env.Null();
  auto reply = Napi::Object::New(env);
  reply.Set("level", static_cast<int>(level * 100 + 0.5f));
  reply.Set("muted", muted != FALSE);
  return reply;
}

struct PowerRequestType {
  std::uint32_t bit;
  POWER_REQUEST_TYPE type;
  const char* setFailure;
};

// Bits match POWER_REQUEST_* in index.js.
constexpr PowerRequestType kRequestTypes[] = {
    {1, PowerRequestSystemRequired, "PowerSetRequest(SystemRequired)"},
    {2, PowerRequestDisplayRequired, "PowerSetRequest(DisplayRequired)"},
    {4, PowerRequestExecutionRequired, "PowerSetRequest(ExecutionRequired)"},
};

struct PowerRequest {
  HANDLE handle = nullptr;
  std::uint32_t types = 0;
};

void Release(PowerRequest* request) {
  if (!request->handle) {
    return;
  }
  for (const auto& entry : kRequestTypes) {
    if (request->types & entry.bit) {
      PowerClearRequest(request->handle, entry.type);
    }
  }
  CloseHandle(request->handle);
  request->handle = nullptr;
  request->types = 0;
}

Napi::Value ThrowWin32(Napi::Env env, const char* call, DWORD code) {
  Napi::Error::New(env, std::string(call) + " failed (" + std::to_string(code) + ")")
      .ThrowAsJavaScriptException();
  return env.Undefined();
}

Napi::Value AcquirePowerRequest(const Napi::CallbackInfo& info) {
  const auto env = info.Env();
  if (info.Length() < 2 || !info[0].IsString() || !info[1].IsNumber()) {
    Napi::TypeError::New(env, "acquirePowerRequest(reason: string, types: number)")
        .ThrowAsJavaScriptException();
    return env.Undefined();
  }
  std::u16string reason = info[0].As<Napi::String>().Utf16Value();
  const auto types = info[1].As<Napi::Number>().Uint32Value();

  REASON_CONTEXT context = {};
  context.Version = POWER_REQUEST_CONTEXT_VERSION;
  context.Flags = POWER_REQUEST_CONTEXT_SIMPLE_STRING;
  context.Reason.SimpleReasonString = reinterpret_cast<LPWSTR>(reason.data());

  auto* request = new PowerRequest();
  const HANDLE handle = PowerCreateRequest(&context);
  if (handle == nullptr || handle == INVALID_HANDLE_VALUE) {
    const DWORD code = GetLastError();
    delete request;
    return ThrowWin32(env, "PowerCreateRequest", code);
  }
  request->handle = handle;

  for (const auto& entry : kRequestTypes) {
    if (!(types & entry.bit)) {
      continue;
    }
    if (!PowerSetRequest(handle, entry.type)) {
      const DWORD code = GetLastError();
      Release(request);
      delete request;
      return ThrowWin32(env, entry.setFailure, code);
    }
    request->types |= entry.bit;
  }

  // The finalizer releases a request whose owner was collected without releasing it.
  return Napi::External<PowerRequest>::New(env, request, [](Napi::Env, PowerRequest* held) {
    Release(held);
    delete held;
  });
}

Napi::Value ReleasePowerRequest(const Napi::CallbackInfo& info) {
  const auto env = info.Env();
  if (info.Length() < 1 || !info[0].IsExternal()) {
    Napi::TypeError::New(env, "releasePowerRequest(request)").ThrowAsJavaScriptException();
    return env.Undefined();
  }
  Release(info[0].As<Napi::External<PowerRequest>>().Data());
  return env.Undefined();
}

Napi::Value IsModernStandbyCapable(const Napi::CallbackInfo& info) {
  const auto env = info.Env();
  SYSTEM_POWER_CAPABILITIES capabilities = {};
  if (!GetPwrCapabilities(&capabilities)) {
    return env.Null();
  }
  return Napi::Boolean::New(env, capabilities.AoAc != FALSE);
}

}  // namespace

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("outputVolume", Napi::Function::New(env, OutputVolume));
  exports.Set("acquirePowerRequest", Napi::Function::New(env, AcquirePowerRequest));
  exports.Set("releasePowerRequest", Napi::Function::New(env, ReleasePowerRequest));
  exports.Set("isModernStandbyCapable", Napi::Function::New(env, IsModernStandbyCapable));
  return exports;
}

NODE_API_MODULE(apimes_studio_windows_power, Init)
