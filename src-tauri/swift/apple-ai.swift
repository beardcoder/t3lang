// t3lang helper for Apple Intelligence (on-device Foundation Models), shipped as a sidecar.
// `apple-ai status`    exits 0 when the model is usable, otherwise prints why to stderr and exits 1.
// `apple-ai translate` reads {"instructions": "...", "texts": [...]} from stdin and writes a JSON
//                      array with one answer per text to stdout.
// Builds on any SDK: without FoundationModels it only reports that the feature is unavailable.
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

struct Request: Decodable {
    let instructions: String
    let texts: [String]
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data(message.utf8))
    exit(1)
}

@main
struct AppleAI {
    static func main() async {
        #if canImport(FoundationModels)
        if #available(macOS 26.0, *) {
            await run()
        }
        #endif
        fail("Apple Intelligence needs macOS 26 or later")
    }
}

#if canImport(FoundationModels)
@available(macOS 26.0, *)
func run() async -> Never {
    if case .unavailable(let reason) = SystemLanguageModel.default.availability {
        switch reason {
        case .deviceNotEligible: fail("This Mac does not support Apple Intelligence")
        case .appleIntelligenceNotEnabled: fail("Apple Intelligence is turned off in System Settings")
        case .modelNotReady: fail("The Apple Intelligence model is not ready yet (still downloading)")
        @unknown default: fail("Apple Intelligence is unavailable (\(reason))")
        }
    }
    if CommandLine.arguments.dropFirst().first == "status" { exit(0) }

    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard let request = try? JSONDecoder().decode(Request.self, from: input) else { fail("Invalid request") }
    var answers: [String] = []
    for text in request.texts {
        // A fresh session per text, so no context leaks from one entry into the next.
        let session = LanguageModelSession(instructions: request.instructions)
        do {
            answers.append(try await session.respond(to: text, options: GenerationOptions(temperature: 0)).content)
        } catch {
            fail("Apple Intelligence: \(error.localizedDescription)")
        }
    }
    FileHandle.standardOutput.write(try! JSONEncoder().encode(answers))
    exit(0)
}
#endif
