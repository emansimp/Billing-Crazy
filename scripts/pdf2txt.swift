// Extracts plain text from PDFs with macOS PDFKit (no third-party dependency).
// Usage: swift scripts/pdf2txt.swift <input.pdf|folder> [output-folder]
// Writes <name>.txt next to each PDF (or into output-folder); prints one line per file.
import Foundation
import PDFKit

let args = CommandLine.arguments
guard args.count >= 2 else { print("usage: swift pdf2txt.swift <pdf|folder> [outdir]"); exit(2) }
let input = URL(fileURLWithPath: args[1])
let outDir = args.count > 2 ? URL(fileURLWithPath: args[2]) : nil
var files: [URL] = []
var isDir: ObjCBool = false
FileManager.default.fileExists(atPath: input.path, isDirectory: &isDir)
if isDir.boolValue {
  files = (try FileManager.default.contentsOfDirectory(at: input, includingPropertiesForKeys: nil)).filter { $0.pathExtension.lowercased() == "pdf" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
} else { files = [input] }
if let o = outDir { try FileManager.default.createDirectory(at: o, withIntermediateDirectories: true) }
for f in files {
  guard let doc = PDFDocument(url: f) else { print("cannot open \(f.lastPathComponent)"); continue }
  var text = ""
  for i in 0..<doc.pageCount { text += "=== page \(i + 1)/\(doc.pageCount) ===\n" + (doc.page(at: i)?.string ?? "") + "\n" }
  let dest = (outDir ?? f.deletingLastPathComponent()).appendingPathComponent(f.deletingPathExtension().lastPathComponent + ".txt")
  try text.write(to: dest, atomically: true, encoding: .utf8)
  print("\(f.lastPathComponent): \(doc.pageCount) page(s), \(text.count) chars")
}
